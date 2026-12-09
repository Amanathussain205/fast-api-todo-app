import os
from pathlib import Path
from uuid import uuid4

from fastapi import (
    FastAPI,
    HTTPException,
    Query,
    status,
    Depends,
    UploadFile,
    File,
    Form
)

from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session
from database import Base, engine, get_db
from models import TodoModel, UserModel
from auth import add_missing_columns, get_current_user, router as auth_router
from datetime import datetime
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse


# =========================================================
# CONFIGURATION
# =========================================================

UPLOAD_DIR = Path("/tmp/uploads") if os.getenv("VERCEL") else Path("uploads")

# Create uploads folder if it doesn't exist
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)


# Create database tables if they don't exist yet
Base.metadata.create_all(bind=engine)

# New columns on the users table (e.g. token_version)
add_missing_columns()

# create_all() never changes a table that already exists, so give the
# old "todos" table its new owner column by hand (safe to run every start).
if engine.dialect.name == "postgresql":
    with engine.begin() as connection:
        connection.execute(text(
            "ALTER TABLE todos ADD COLUMN IF NOT EXISTS user_id INTEGER "
            "REFERENCES users(id) ON DELETE CASCADE"
        ))
        connection.execute(text(
            "CREATE INDEX IF NOT EXISTS ix_todos_user_id ON todos (user_id)"
        ))


# =========================================================
# FASTAPI APPLICATION
# =========================================================

app = FastAPI(
    title="Simple Todo API",
    description="A basic Todo application using FastAPI and PostgreSQL",
    version="2.0.0",
)


# =========================================================
# CORS (lets the web frontend call the API from another origin)
# =========================================================

# Comma-separated list, e.g. "http://localhost:5500". Defaults to all origins.
CORS_ORIGINS = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "*").split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)


# =========================================================
# ACCOUNTS (/auth/signup, /auth/login, /auth/google, /auth/me)
# =========================================================

app.include_router(auth_router)


# =========================================================
# STATIC FILES
# =========================================================

# Make uploaded files accessible through the browser
app.mount(
    "/uploads",
    StaticFiles(directory=str(UPLOAD_DIR)),
    name="uploads"
)

# Serve the web frontend at /app (open http://127.0.0.1:8000/app)
WEB_DIR = Path(__file__).resolve().parent / "web"

if WEB_DIR.exists():
    app.mount(
        "/app",
        StaticFiles(directory=str(WEB_DIR), html=True),
        name="web"
    )


@app.get("/app", include_in_schema=False)
def web_app_redirect():
    # "/app" without a trailing slash -> "/app/"
    return RedirectResponse(url="/app/")


# =========================================================
# PYDANTIC MODELS
# =========================================================

class Todo(BaseModel):

    # Todo ID
    id: int

    # Todo text
    title: str

    # Completion status
    completed: bool

    # Creation time
    created_at: datetime

    # Update time
    updated_at: datetime

    # Optional uploaded file
    file_path: str | None = None

    # Allow SQLAlchemy objects
    model_config = {
        "from_attributes": True
    }


# =========================================================
# FILE HELPERS
# =========================================================

async def save_uploaded_file(file: UploadFile) -> str:
    """Save an uploaded file using a unique filename."""

    # Get original file extension
    extension = Path(file.filename or "").suffix

    # Generate unique filename
    unique_filename = f"{uuid4().hex}{extension}"

    # Build physical file path
    physical_path = UPLOAD_DIR / unique_filename

    # Read uploaded file
    contents = await file.read()

    # Save file
    with open(physical_path, "wb") as f:
        f.write(contents)

    # Return database path
    return f"uploads/{unique_filename}"


def delete_physical_file(file_path: str | None):
    """Delete a stored file from the uploads folder."""

    if not file_path:
        return

    # Get only the filename
    filename = Path(file_path).name

    # Build physical path
    physical_path = UPLOAD_DIR / filename

    # Delete if it exists
    if physical_path.exists():
        physical_path.unlink()


# =========================================================
# HOME
# =========================================================

@app.get("/")
def home():

    return {
        "message": "Todo API is running"
    }


# =========================================================
# CREATE TODO + OPTIONAL FILE
# =========================================================

@app.post(
    "/todos",
    response_model=Todo,
    status_code=status.HTTP_201_CREATED
)
async def create_todo(

    # Todo text
    title: str = Form(...),

    # Optional uploaded file
    file: UploadFile | None = File(None),

    # Database session
    db: Session = Depends(get_db),

    # Logged-in user (401 if the token is missing or expired)
    user: UserModel = Depends(get_current_user)
):

    # Start with no file
    file_path = None

    # Save file if provided
    if file is not None:
        file_path = await save_uploaded_file(file)

    # Create Todo
    todo = TodoModel(
        title=title,
        completed=False,
        file_path=file_path,
        user_id=user.id
    )

    # Add to database
    db.add(todo)

    # Save
    db.commit()

    # Refresh
    db.refresh(todo)

    return todo


# =========================================================
# GET ALL TODOS
# =========================================================

@app.get("/todos", response_model=list[Todo])
def get_todos(
    completed: bool | None = Query(
        default=None,
        description="Filter Todos by completion status"
    ),
    db: Session = Depends(get_db),

    # Logged-in user (401 if the token is missing or expired)
    user: UserModel = Depends(get_current_user)
):

    # Start query (only this user's Todos)
    query = db.query(TodoModel).filter(TodoModel.user_id == user.id)

    # Apply completion filter
    if completed is not None:
        query = query.filter(
            TodoModel.completed == completed
        )

    # Get Todos
    todo_list = query.all()

    return todo_list


# =========================================================
# GET ONE TODO
# =========================================================

@app.get("/todos/{todo_id}", response_model=Todo)
def get_todo(
    todo_id: int,
    db: Session = Depends(get_db),

    # Logged-in user (401 if the token is missing or expired)
    user: UserModel = Depends(get_current_user)
):

    # Find Todo
    todo = db.query(TodoModel).filter(
        TodoModel.id == todo_id,
        TodoModel.user_id == user.id
    ).first()

    # Todo doesn't exist
    if todo is None:
        raise HTTPException(
            status_code=404,
            detail="Todo not found"
        )

    return todo


# =========================================================
# UPDATE TODO + OPTIONAL FILE
# =========================================================

@app.put(
    "/todos/{todo_id}",
    response_model=Todo
)
async def update_todo(

    # Todo ID
    todo_id: int,

    # Optional new title
    title: str | None = Form(None),

    # Optional completion status
    completed: bool | None = Form(None),

    # Optional replacement file
    file: UploadFile | None = File(None),

    # Whether to remove the current file
    remove_file: bool = Form(False),

    # Database session
    db: Session = Depends(get_db),

    # Logged-in user (401 if the token is missing or expired)
    user: UserModel = Depends(get_current_user)
):

    # Find Todo
    todo = db.query(TodoModel).filter(
        TodoModel.id == todo_id,
        TodoModel.user_id == user.id
    ).first()

    # Todo doesn't exist
    if todo is None:
        raise HTTPException(
            status_code=404,
            detail="Todo not found"
        )

    # Update title
    if title is not None:

        if not title.strip():

            raise HTTPException(
                status_code=400,
                detail="Todo title cannot be empty"
            )

        todo.title = title

    # Update completion status
    if completed is not None:
        todo.completed = completed

    # -----------------------------------------------------
    # FILE HANDLING
    # -----------------------------------------------------

    # If a new file is uploaded
    if file is not None:

        # Remember old file
        old_file_path = todo.file_path

        # Save new file
        new_file_path = await save_uploaded_file(file)

        # Update database path
        todo.file_path = new_file_path

        # Delete old file
        delete_physical_file(old_file_path)

    # Otherwise, remove existing file if requested
    elif remove_file:

        # Delete physical file
        delete_physical_file(todo.file_path)

        # Remove database reference
        todo.file_path = None

    # Save changes
    db.commit()

    # Refresh
    db.refresh(todo)

    return todo


# =========================================================
# DELETE TODO
# =========================================================

@app.delete("/todos/{todo_id}")
def delete_todo(
    todo_id: int,
    db: Session = Depends(get_db),

    # Logged-in user (401 if the token is missing or expired)
    user: UserModel = Depends(get_current_user)
):

    # Find Todo
    todo = db.query(TodoModel).filter(
        TodoModel.id == todo_id,
        TodoModel.user_id == user.id
    ).first()

    if todo is None:
        raise HTTPException(
            status_code=404,
            detail="Todo not found"
        )

    # Delete attached physical file
    delete_physical_file(todo.file_path)

    # Delete database record
    db.delete(todo)

    # Save
    db.commit()

    return {
        "message": "Todo deleted successfully"
    }


# =========================================================
# DELETE ALL TODOS
# =========================================================

@app.delete("/todos")
def delete_all_todos(
    db: Session = Depends(get_db),

    # Logged-in user (401 if the token is missing or expired)
    user: UserModel = Depends(get_current_user)
):

    # Get all of this user's Todos
    todos = db.query(TodoModel).filter(TodoModel.user_id == user.id).all()

    # Delete physical files
    for todo in todos:
        delete_physical_file(todo.file_path)

    # Delete database records
    for todo in todos:
        db.delete(todo)

    # Save
    db.commit()

    return {
        "message": "All Todos deleted successfully"
    }