# ✅ FastAPI ToDo App

A full-stack todo app: a **FastAPI** REST backend with **PostgreSQL** persistence via **SQLAlchemy**, optional **file attachments**, and a **Streamlit** frontend that talks to the API.

## Features

- **CRUD API** for todos: create, list, get one, update, delete one, delete all
- **Filter by status:** `GET /todos?completed=true|false`
- **File attachments:** attach an image or file to a todo, replace it, or remove it. Files are saved with unique names and served from `/uploads`
- **Automatic timestamps:** `created_at` and `updated_at` on every todo
- **Input validation** with Pydantic and clear `404` / `400` errors
- **Streamlit UI:** dashboard metrics (total / completed / pending), add and edit forms, status filter, inline image previews

## Tech stack

`Python` · `FastAPI` · `SQLAlchemy 2.0` · `PostgreSQL` (psycopg 3) · `Pydantic` · `Streamlit` · `Requests` · vanilla `HTML`/`CSS`/`JavaScript`

## Project structure

```
todo_app.py      FastAPI app: routes, file handling, DB session dependency
database.py      SQLAlchemy engine and session (reads DATABASE_URL from .env)
models.py        TodoModel table definition
frontend.py      Streamlit frontend that calls the API
web/             Web frontend served at /app (HTML, CSS, JS)
.env.example     Template for your local settings
```

## API endpoints

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/` | Health check |
| `POST` | `/todos` | Create a todo (form fields: `title`, optional `file`) |
| `GET` | `/todos` | List todos, optionally filtered by `completed` |
| `GET` | `/todos/{id}` | Get one todo |
| `PUT` | `/todos/{id}` | Update `title`, `completed`, replace `file`, or `remove_file` |
| `DELETE` | `/todos/{id}` | Delete a todo and its attachment |
| `DELETE` | `/todos` | Delete all todos |
| `POST` | `/auth/signup` | Create an account (`name`, `email`, `password`) |
| `POST` | `/auth/login` | Log in with email and password |
| `POST` | `/auth/google` | Log in with a Google ID token (`credential`) |
| `POST` | `/auth/forgot-password` | Email a one-time reset link (`email`) |
| `POST` | `/auth/reset-password` | Set a new password from that link (`token`, `password`) |
| `GET` | `/auth/me` | The logged-in user |
| `GET` | `/auth/config` | Whether Google sign-in is enabled |

Every `/todos` endpoint needs a login: send `Authorization: Bearer <access_token>`. Each user only sees their own todos.

## Accounts

Passwords are hashed with bcrypt and never stored as plain text. Logging in returns a JWT access token (valid 7 days by default) that the web app keeps in `localStorage`. The web app opens on `/app/login.html` until you log in.

Environment variables:

| Variable | Needed | What it does |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Neon / PostgreSQL connection string |
| `JWT_SECRET` | Yes on Vercel | Long random string that signs login tokens. Make one with `python -c "import secrets; print(secrets.token_urlsafe(48))"` |
| `GOOGLE_CLIENT_ID` | No | Turns on "Continue with Google" (OAuth client id from Google Cloud Console) |
| `JWT_EXPIRE_DAYS` | No | How long a login lasts, default 7 |
| `RESEND_API_KEY` | For reset emails | API key from resend.com. Without it, the reset link is only written to the server log |
| `EMAIL_FROM` | No | Sender, e.g. `Todo <no-reply@yourdomain.com>`. The default `onboarding@resend.dev` only delivers to your own Resend account email |
| `APP_URL` | No | Public address used in reset links. On Vercel the production address is used automatically |

**Forgot password:** the link is valid for 30 minutes and works once. Resetting logs you out on every other device.

**Too many tries:** after 5 wrong passwords for one email (or 30 from one IP address) in 15 minutes, logins wait until the oldest try is 15 minutes old. Reset emails are limited to 3 per address per hour, and sign-ups to 10 per IP address per hour.

Todos created before accounts existed have no owner, so they no longer appear in the app.
The Streamlit frontend (`frontend.py`) does not log in yet, so it can't load todos anymore.

Interactive docs are available at `http://127.0.0.1:8000/docs` once the API is running.

## Getting started

**1. Clone and install**

```bash
git clone https://github.com/Amanathussain205/fast-api-todo-app.git
cd fast-api-todo-app
python -m venv .venv
.venv\Scripts\activate          # Windows; use `source .venv/bin/activate` on macOS/Linux
pip install -r requirements.txt
```

**2. Configure the database**

Create a PostgreSQL database (for example `todo_db`), then:

```bash
cp .env.example .env            # Windows: copy .env.example .env
```

Edit `.env` and set `DATABASE_URL` to your own connection string. The `todos` table is created automatically the first time the API starts.

**3. Run the API**

```bash
uvicorn todo_app:app --reload
```

**4. Open the web app**

With the API running, open **http://127.0.0.1:8000/app**. The API serves the web frontend itself, so there's nothing else to start.

The original Streamlit frontend still works too, in a second terminal:

```bash
streamlit run frontend.py
```

## Web frontend

The `web/` folder is a plain HTML, CSS and JavaScript app with no build step.

- **Progress at a glance:** the headline counts what's left, and a highlighter bar fills as you finish tasks.
- **Quick capture:** type and press Enter. Attach a file with the paperclip, by dropping it on the box, or by pasting an image.
- **Finish with one click:** ticking a task swipes a highlighter across it.
- **Filter, search and sort:** All, To do and Done tabs, search as you type, and five sort orders.
- **Edit in place:** rename a task, mark it done, replace its attachment or remove it.
- **Image previews** with a full-size viewer, and links for other files.
- **Safe deletes:** click delete twice to confirm a single task; *Delete all* asks first.
- Keyboard shortcuts (`N` new task, `/` search), light and dark themes, and a mobile layout.
- If the API isn't running, the page says so and shows the command to start it.

To host the frontend somewhere else, open `web/index.html` from any static server and set the API address with the gear button. The API allows cross-origin requests; set `CORS_ORIGINS` in `.env` (comma-separated) to restrict them.

## What I learned

- Structuring a FastAPI project with a database session dependency (`Depends(get_db)`)
- Modelling tables with SQLAlchemy 2.0 typed mappings
- Handling multipart form data and file uploads safely (unique filenames, cleanup on replace/delete)
- Connecting a Streamlit frontend to a REST API
