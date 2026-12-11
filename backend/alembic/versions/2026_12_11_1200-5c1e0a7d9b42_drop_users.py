"""Drop the users table of the removed guest accounts

Revision ID: 5c1e0a7d9b42
Revises: 907e5f7a53ee
Create Date: 2026-12-11 12:00:00

"""

from typing import TYPE_CHECKING

import sqlalchemy as sa
from alembic import op

if TYPE_CHECKING:
    from collections.abc import Sequence

# revision identifiers, used by Alembic.
revision: str = "5c1e0a7d9b42"
down_revision: str | None = "907e5f7a53ee"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # One-way for the data: downgrade brings back an empty table, not the rows.
    op.drop_table("users")


def downgrade() -> None:
    # The schema as of 907e5f7a53ee: no indexes beyond the primary key and the unique username.
    op.create_table(
        "users",
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("username", sa.String(length=40), nullable=False),
        sa.Column("display_name", sa.String(length=80), nullable=True),
        sa.Column("preferred_locale", sa.String(length=16), nullable=False),
        sa.Column("password_hash", sa.String(length=255), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("username"),
    )
