"""AG-1 Disaster Assessment. Rule-based scoring for every feed the platform
ingests (water level, USGS magnitude, Open-Meteo wind/rain/heat/river
discharge, GDACS alert level), with Groq reasoning on top when a key is set.

An LLM failure or malformed response is never reported as a successful
rationale: it falls through to the rules with `fallback_used=True` and the
reason in `metadata`. When the LLM does answer, its severity can raise the
rule score but never lower it below a threshold the data actually crossed."""

import json

from pydantic import ValidationError

from app.agents.base import AgentContext, AgentResult, BaseAgent
from app.agents.disaster_assessment.prompts import build_prompt
from app.agents.disaster_assessment.rules import Finding, findings_for_event
from app.agents.disaster_assessment.schemas import AG1LLMOutput
from app.models.agent import AgentStatusEnum


class DisasterAssessmentAgent(BaseAgent):
    id = "AG-1"
    triggers = frozenset({"iot", "weather", "satellite"})

    def execute(self, context: AgentContext) -> AgentResult:
        if not context.events:
            return AgentResult(
                agent_id=self.id,
                incident_id=context.incident_id,
                status=AgentStatusEnum.SUCCESS,
                confidence=0.5,
                reasoning="No events to assess.",
                evidence=["no-events"],
                recommendations=[{"action": "monitor"}],
            )

        scored = self._score_events(context)

        fallback_reason: str | None = None
        if context.llm is not None:
            llm_result, fallback_reason = self._try_llm(context, scored)
            if llm_result is not None:
                return llm_result

        return self._threshold_reasoning(context, scored, fallback_reason=fallback_reason)

    @staticmethod
    def _score_events(context: AgentContext) -> list[tuple[dict, Finding]]:
        return [(e, f) for e in context.events for f in findings_for_event(e)]

    @staticmethod
    def _worst(scored: list[tuple[dict, Finding]]) -> tuple[dict, Finding] | None:
        crossed = [(e, f) for e, f in scored if f.severity > 0]
        return max(crossed, key=lambda ef: ef[1].severity) if crossed else None

    def _try_llm(self, context: AgentContext, scored: list[tuple[dict, Finding]]) -> tuple[AgentResult | None, str | None]:
        """Returns (result, None) on genuine LLM success, else (None, reason)
        so the threshold fallback can report exactly why it was used."""
        events_summary = "\n".join(
            f"- {e.get('source_type')} from {e.get('source_id', 'unknown')}: {json.dumps(e.get('payload', {}))}"
            for e in context.events
        )
        rule_summary = "\n".join(f"- {f.description} (rule severity {f.severity:.2f})" for _, f in scored)
        llm_result = context.llm.reason(build_prompt(events_summary, rule_summary), max_tokens=200)

        if llm_result.status != "SUCCESS":
            return None, llm_result.fallback_reason

        try:
            parsed = AG1LLMOutput.model_validate_json(llm_result.content)
        except (ValidationError, ValueError) as exc:
            return None, f"LLM response could not be parsed as structured JSON: {exc}"

        worst = self._worst(scored)
        rule_severity = worst[1].severity if worst else 0.0
        severity = max(parsed.severity, rule_severity)
        reasoning = parsed.rationale
        action = parsed.action
        if rule_severity > parsed.severity:
            reasoning += f" Raised to {rule_severity:.2f} because {worst[1].description}."
            if rule_severity >= 0.5 and action == "monitor":
                action = "raise_severity"

        result = AgentResult(
            agent_id=self.id,
            incident_id=context.incident_id,
            status=AgentStatusEnum.SUCCESS,
            confidence=0.85,
            reasoning=reasoning,
            evidence=context.evidence_event_ids or ["no-evidence"],
            recommendations=[{"action": action, "severity": severity}],
            metadata={"reasoning_mode": "llm", "model": llm_result.model,
                      "llm_severity": parsed.severity, "rule_severity": rule_severity},
        )
        return result, None

    def _threshold_reasoning(self, context: AgentContext, scored: list[tuple[dict, Finding]],
                             fallback_reason: str | None) -> AgentResult:
        worst = self._worst(scored)
        if worst is None:
            action = "monitor"
            checked = ", ".join(sorted({f.metric for _, f in scored}))
            reasoning = (f"Checked {checked}: no reading crossed a warning level." if checked
                         else "No reading in this event has a configured rule.")
            evidence = [e["event_id"] for e in context.events if "event_id" in e] or ["no-evidence"]
            confidence = 0.5
            worst_severity = 0.0
        else:
            worst_event, finding = worst
            worst_severity = finding.severity
            action = "raise_severity" if worst_severity >= 0.5 else "monitor"
            others = [f.description for _, f in scored if f.severity > 0 and f is not finding]
            reasoning = finding.description + "." + (f" Also: {'; '.join(others)}." if others else "")
            evidence = [worst_event["event_id"]] if "event_id" in worst_event else ["no-evidence"]
            confidence = 1.0

        status = AgentStatusEnum.DEGRADED if fallback_reason else AgentStatusEnum.SUCCESS
        metadata = {"reasoning_mode": "deterministic_fallback"}
        if fallback_reason:
            metadata["fallback_reason"] = fallback_reason

        return AgentResult(
            agent_id=self.id,
            incident_id=context.incident_id,
            status=status,
            confidence=confidence,
            reasoning=reasoning,
            evidence=evidence,
            recommendations=[{"action": action, "severity": worst_severity}],
            fallback_used=bool(fallback_reason),
            metadata=metadata,
        )
