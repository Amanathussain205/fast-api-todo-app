import os

from dotenv import load_dotenv
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker, DeclarativeBase

# Load settings from the .env file (never commit .env)
load_dotenv()

# PostgreSQL database URL, read from the environment
DATABASE_URL = os.getenv("DATABASE_URL")

if not DATABASE_URL:
    raise RuntimeError(
        "DATABASE_URL is not set. Copy .env.example to .env and fill it in."
    )

# Hosts like Neon give "postgres://" or "postgresql://"; this app uses psycopg (v3)
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = "postgresql://" + DATABASE_URL[len("postgres://"):]
if DATABASE_URL.startswith("postgresql://"):
    DATABASE_URL = "postgresql+psycopg://" + DATABASE_URL[len("postgresql://"):]

# Create the SQLAlchemy engine (pre_ping drops dead serverless connections)
engine = create_engine(DATABASE_URL, pool_pre_ping=True)

# Create a Session factory
SessionLocal = sessionmaker(bind=engine)


# Base class for our database models
class Base(DeclarativeBase):
    pass


def get_db():
    """Give each request its own database session, closed afterwards."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
