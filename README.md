# Richi.ai a Chatbot.

<img width="1892" height="948" alt="Screenshot 2026-10-06 205224" src="https://github.com/user-attachments/assets/03f5b820-fa72-492f-ae3e-7f6e2be1c360" />

An AI chatbot built with Flask, Groq's API, and a NoSQL database (MongoDB with automatic TinyDB fallback), featuring a Claude/Gemini-inspired conversational interface.

## What's inside
```
chatbot_project/
├── app.py              # Flask backend, Groq API & conversation routes
├── db.py               # NoSQL persistence (MongoDB primary, TinyDB fallback)
├── templates/index.html
├── templates/auth.html # login / register page
├── static/style.css
├── static/script.js
├── requirements.txt
├── Procfile            # for Render/Railway
├── .env.example
└── README.md
```

## What it does

- Email + password accounts: first-time users register, returning users sign in, with logout
- Each account gets its own private workspace and conversation history
- Claude/Gemini-style editorial workspace with warm light & dark modes
- Collapsible sidebar with date-grouped conversation history, live search, rename, and delete
- Welcome screen surfaces the 4 most recent chats as one-click shortcuts, instead of generic prompt cards
- Markdown rendering with syntax-styled code blocks, copy buttons, and response regeneration
- Generates images only when the user explicitly asks (e.g. "draw a cat"), powered by Pollinations; request wording is stripped so only the subject reaches the image model, and wide/tall/portrait requests pick a matching aspect ratio
- Talks to Groq LLMs (`openai/gpt-oss-20b`, `openai/gpt-oss-120b`)
- Persists conversations and messages in **MongoDB** (with automatic **TinyDB** JSON fallback if MongoDB is unavailable)

## Tech stack

- **Backend:** Python + Flask
- **Database:** NoSQL — MongoDB (`pymongo`) with TinyDB fallback
- **Frontend:** Vanilla HTML/CSS/JS (zero frameworks)
- **AI:** Groq API (OpenAI-compatible, free tier)
- **Hosting:** Render (free web service) + UptimeRobot `/health` pings

## Running it locally

```bash
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
```

Copy `.env.example` to `.env` and add your own Groq API key (get one free at
console.groq.com) and optional `MONGO_URI` (defaults to `mongodb://127.0.0.1:27017/`). Then:

```bash
python app.py
```

Open `http://localhost:5000` in your browser.

## Deploying

Pushed to GitHub and deployed on Render's free tier. Environment variables
(`GROQ_API_KEY`, `MODEL`, `SECRET_KEY`, `MONGO_URI`) are set in Render's dashboard, not
committed to the repo — `.env` is git-ignored.

Render's free tier sleeps after 15 minutes of no traffic, so an
UptimeRobot monitor pinging `/health` every 5 minutes keeps it responsive.

## Notes:

Groq occasionally retires older models — if you get a 404 on the chat
endpoint, check console.groq.com/docs/models for the current list and
update `MODEL` in your `.env`.

## License

MIT — do whatever you want with it.
