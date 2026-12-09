from datetime import datetime

from sqlalchemy import ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from database import Base


# SQLAlchemy model representing the "users" table
class UserModel(Base):

    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)

    # Stored lower-case so "Ali@x.com" and "ali@x.com" are the same account
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)

    name: Mapped[str] = mapped_column(String(100), default="")

    # bcrypt hash; empty for accounts that only use Google sign-in
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)

    # Google's stable account id ("sub"); empty for email/password accounts
    google_sub: Mapped[str | None] = mapped_column(
        String(255), unique=True, nullable=True
    )

    created_at: Mapped[datetime] = mapped_column(default=datetime.now)


# SQLAlchemy model representing the "todos" table
class TodoModel(Base):

    # Name of the table in PostgreSQL
    __tablename__ = "todos"

    # Todo ID
    id: Mapped[int] = mapped_column(
        primary_key=True,
        index=True
    )

    # Todo text
    title: Mapped[str] = mapped_column(
        String(100)
    )

    # Completion status
    completed: Mapped[bool] = mapped_column(
        default=False
    )

    # Todo priority
    priority: Mapped[int] = mapped_column(
        default=1
    )

    # When the Todo was created
    created_at: Mapped[datetime] = mapped_column(
        default=datetime.now
    )

    # When the Todo was updated
    updated_at: Mapped[datetime] = mapped_column(
        default=datetime.now,
        onupdate=datetime.now
    )

    # Owner of this Todo (every user only sees their own)
    user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=True
    )

    # Optional uploaded file path
    file_path: Mapped[str | None] = mapped_column(
        String(255),
        nullable=True
    )