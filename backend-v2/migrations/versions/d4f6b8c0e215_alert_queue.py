"""alerts.recommendation_id, alerts.deliver_after (approval alert queue)

Revision ID: d4f6b8c0e215
Revises: b2d4f6a8c102
Create Date: 2026-12-11 13:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'd4f6b8c0e215'
down_revision: Union[str, None] = 'b2d4f6a8c102'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # alerts.status is a VARCHAR(20) enum (native_enum=False, no CHECK), so the
    # new QUEUED / CANCELLED values need no schema change.
    with op.batch_alter_table('alerts') as batch:
        batch.add_column(sa.Column('recommendation_id', sa.Uuid(), nullable=True))
        batch.add_column(sa.Column('deliver_after', sa.DateTime(timezone=True), nullable=True))
        batch.create_foreign_key('fk_alerts_recommendation_id', 'recommendations', ['recommendation_id'], ['id'])
        batch.create_index('ix_alerts_recommendation_id', ['recommendation_id'])


def downgrade() -> None:
    with op.batch_alter_table('alerts') as batch:
        batch.drop_index('ix_alerts_recommendation_id')
        batch.drop_constraint('fk_alerts_recommendation_id', type_='foreignkey')
        batch.drop_column('deliver_after')
        batch.drop_column('recommendation_id')
