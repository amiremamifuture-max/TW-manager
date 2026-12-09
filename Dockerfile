FROM node:20-alpine AS web
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM python:3.11-slim
WORKDIR /app
ENV PYTHONPATH=/app/backend PYTHONUNBUFFERED=1
COPY pyproject.toml .
RUN pip install --no-cache-dir "aiogram>=3.7,<4" "aiosqlite>=0.20" "apscheduler>=3.10,<4" "asyncpg>=0.29" "fastapi>=0.115" "httpx>=0.27" "pydantic-settings>=2.4" "python-dotenv>=1" "sqlalchemy[asyncio]>=2.0" "uvicorn[standard]>=0.30"
COPY backend ./backend
COPY migrations ./migrations
COPY --from=web /src/dist ./dist
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
