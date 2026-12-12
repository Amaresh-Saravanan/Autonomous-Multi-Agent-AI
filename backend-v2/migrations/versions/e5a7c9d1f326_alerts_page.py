"""Alerts/Recommendations pages: incident numbers, alert acknowledgement,
agency notification channels, alert deliveries

Revision ID: e5a7c9d1f326
Revises: d4f6b8c0e215
Create Date: 2026-12-11 15:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'e5a7c9d1f326'
down_revision: Union[str, None] = 'd4f6b8c0e215'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

FIRST_INCIDENT_NUMBER = 1001


def upgrade() -> None:
    with op.batch_alter_table('incidents') as batch:
        batch.add_column(sa.Column('number', sa.Integer(), nullable=True))

    # Backfill existing incidents in creation order, then enforce uniqueness.
    bind = op.get_bind()
    rows = bind.execute(sa.text('SELECT id FROM incidents ORDER BY created_at, id')).fetchall()
    for offset, (incident_id,) in enumerate(rows):
        bind.execute(sa.text('UPDATE incidents SET number = :n WHERE id = :id'),
                     {'n': FIRST_INCIDENT_NUMBER + offset, 'id': incident_id})
    with op.batch_alter_table('incidents') as batch:
        batch.create_unique_constraint('uq_incidents_number', ['number'])

    with op.batch_alter_table('alerts') as batch:
        batch.add_column(sa.Column('acknowledged_by_user_id', sa.Uuid(), nullable=True))
        batch.add_column(sa.Column('acknowledged_at', sa.DateTime(timezone=True), nullable=True))
        batch.create_foreign_key('fk_alerts_acknowledged_by_user_id', 'users', ['acknowledged_by_user_id'], ['id'])

    op.create_table(
        'agency_channels',
        sa.Column('agency_id', sa.Uuid(), nullable=False),
        sa.Column('channel', sa.Enum('CONSOLE', 'EMAIL', 'WEBHOOK', name='channelenum', native_enum=False, length=20), nullable=False),
        sa.Column('target', sa.String(length=500), nullable=False),
        sa.Column('enabled', sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(['agency_id'], ['agencies.id']),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_agency_channels_agency_id', 'agency_channels', ['agency_id'])

    op.create_table(
        'alert_deliveries',
        sa.Column('alert_id', sa.Uuid(), nullable=False),
        sa.Column('recipient_agency_id', sa.Uuid(), nullable=True),
        sa.Column('recipient', sa.String(length=200), nullable=False),
        sa.Column('channel', sa.Enum('CONSOLE', 'EMAIL', 'WEBHOOK', name='channelenum', native_enum=False, length=20), nullable=False),
        sa.Column('target', sa.String(length=500), nullable=True),
        sa.Column('status', sa.Enum('QUEUED', 'DELIVERED', 'RETRYING', 'FAILED', 'CANCELLED', name='deliverystatusenum', native_enum=False, length=20), nullable=False),
        sa.Column('attempt', sa.Integer(), nullable=False),
        sa.Column('max_attempts', sa.Integer(), nullable=False),
        sa.Column('error_code', sa.Integer(), nullable=True),
        sa.Column('last_attempt_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('next_attempt_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(['alert_id'], ['alerts.id']),
        sa.ForeignKeyConstraint(['recipient_agency_id'], ['agencies.id']),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_alert_deliveries_alert_id', 'alert_deliveries', ['alert_id'])
    op.create_index('ix_alert_deliveries_status_next', 'alert_deliveries', ['status', 'next_attempt_at'])


def downgrade() -> None:
    op.drop_index('ix_alert_deliveries_status_next', table_name='alert_deliveries')
    op.drop_index('ix_alert_deliveries_alert_id', table_name='alert_deliveries')
    op.drop_table('alert_deliveries')
    op.drop_index('ix_agency_channels_agency_id', table_name='agency_channels')
    op.drop_table('agency_channels')
    with op.batch_alter_table('alerts') as batch:
        batch.drop_constraint('fk_alerts_acknowledged_by_user_id', type_='foreignkey')
        batch.drop_column('acknowledged_at')
        batch.drop_column('acknowledged_by_user_id')
    with op.batch_alter_table('incidents') as batch:
        batch.drop_constraint('uq_incidents_number', type_='unique')
        batch.drop_column('number')
