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

    # Goes up on every password reset; older login tokens stop working
    token_version: Mapped[int] = mapped_column(default=0, server_default="0")

    created_at: Mapped[datetime] = mapped_column(default=datetime.now)


# One-time "forgot password" links (only a hash of the secret is stored)
class PasswordResetModel(Base):

    __tablename__ = "password_resets"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column()
    used_at: Mapped[datetime | None] = mapped_column(nullable=True)


# Recent login / sign-up / reset attempts, used to slow down password guessing
class AuthAttemptModel(Base):

    __tablename__ = "auth_attempts"

    id: Mapped[int] = mapped_column(primary_key=True)
    # e.g. "login:ali@x.com" or "login-ip:1.2.3.4"
    key: Mapped[str] = mapped_column(String(255), index=True)
    created_at: Mapped[datetime] = mapped_column(index=True)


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