"""Live pages and security pass: token versions for session revocation,
citizen report review, team/ambulance incident assignment

Revision ID: f6b8d0e2a437
Revises: e5a7c9d1f326
Create Date: 2026-12-12 10:30:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'f6b8d0e2a437'
down_revision: Union[str, None] = 'e5a7c9d1f326'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('users') as batch:
        batch.add_column(sa.Column('token_version', sa.Integer(), nullable=False, server_default='0'))

    with op.batch_alter_table('citizen_reports') as batch:
        batch.add_column(sa.Column('review_status', sa.String(length=20), nullable=False, server_default='pending'))
        batch.add_column(sa.Column('reviewed_by', sa.String(length=255), nullable=True))
        batch.add_column(sa.Column('reviewed_at', sa.DateTime(timezone=True), nullable=True))

    with op.batch_alter_table('rescue_teams') as batch:
        batch.add_column(sa.Column('assigned_incident_id', sa.Uuid(), nullable=True))
        batch.create_foreign_key('fk_rescue_teams_assigned_incident_id', 'incidents',
                                 ['assigned_incident_id'], ['id'])

    with op.batch_alter_table('ambulances') as batch:
        batch.add_column(sa.Column('assigned_incident_id', sa.Uuid(), nullable=True))
        batch.create_foreign_key('fk_ambulances_assigned_incident_id', 'incidents',
                                 ['assigned_incident_id'], ['id'])


def downgrade() -> None:
    with op.batch_alter_table('ambulances') as batch:
        batch.drop_constraint('fk_ambulances_assigned_incident_id', type_='foreignkey')
        batch.drop_column('assigned_incident_id')
    with op.batch_alter_table('rescue_teams') as batch:
        batch.drop_constraint('fk_rescue_teams_assigned_incident_id', type_='foreignkey')
        batch.drop_column('assigned_incident_id')
    with op.batch_alter_table('citizen_reports') as batch:
        batch.drop_column('reviewed_at')
        batch.drop_column('reviewed_by')
        batch.drop_column('review_status')
    with op.batch_alter_table('users') as batch:
        batch.drop_column('token_version')
