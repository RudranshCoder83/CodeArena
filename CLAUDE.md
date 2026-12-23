# Code Arena

## Project summary

Code Arena is a full-stack competitive coding platform. It provides a dark, neon-style landing page and authenticated dashboard for ratings, leaderboards, match history, player search, and a planned 1v1 code duel system. The repository is split into a React/Vite frontend and an Express/MongoDB backend.

## Tech stack

- Frontend: React 19, TypeScript, Vite, React Router 7, Tailwind CSS 4, Axios, React Hot Toast
- Backend: Node.js, Express 5, TypeScript, Mongoose/MongoDB, JWT, bcrypt, Passport Google OAuth
- Code execution: Judge0-compatible API
- Problem data: JSON files under `server/data/`

## Repository layout

- `client/src/App.tsx`: top-level routes and protected dashboard route
- `client/src/Context/AuthContext.tsx`: client auth state and login/register helpers
- `client/src/api/Axios.tsx`: Axios instance and bearer-token interceptor
- `client/src/Components/`: shared UI components, including the landing-page code preview
- `client/src/Section/`: landing page sections
- `client/src/dashboard/`: dashboard pages, layout, and player search
- `server/server.ts`: Express startup, CORS, Passport, and route registration
- `server/routes/`: auth, user, and match endpoints
- `server/controllers/`: route handlers
- `server/models/`: Mongoose `User` and `Match` schemas
- `server/middleware/auth.ts`: JWT bearer authentication
- `server/config/passport.ts`: Google OAuth linking and account creation
- `server/utils/problem.ts`: problem/testcase loading helpers
- `server/utils/judge0.ts`: remote Judge0 code execution
- `server/data/questions.json`: coding problems
- `server/data/testcases.json`: hidden testcases

## Main flows

1. Local authentication uses `/api/auth/signup` and `/api/auth/signin`, stores the returned JWT in `localStorage`, and restores the session through `/api/auth/me`.
2. Google authentication starts at `/api/auth/google`; the callback creates or links a user and redirects to `/auth/success?token=...`, which stores the JWT and opens the dashboard.
3. Protected API requests send `Authorization: Bearer <token>`.
4. The dashboard loads stats, leaderboard entries, and match history from protected/public API endpoints.
5. Matchmaking is currently a UI placeholder. Friends and match-history dashboard pages are also not fully implemented.

## API surface

- `POST /api/auth/signup`
- `POST /api/auth/signin`
- `GET /api/auth/me`
- `GET /api/auth/google`
- `GET /api/auth/google/callback`
- `GET /api/user/leaderboard?limit=5`
- `GET /api/user/search?q=...`
- `GET /api/match/history?page=1&limit=10`

## Data model

- `User`: username, email, optional password/Google ID/avatar, auth provider, rating, wins, losses, timestamps
- `Match`: two players, optional winner, per-player rating-change fields, status, timestamps
- Match statuses: `completed`, `forfeit`, or `draw`
- Default rating: `1200`

## Development commands

```bash
# Frontend
cd client
npm install
npm run dev
npm run build
npm run lint

# Backend
cd server
npm install
npm run server
npm run build
npm start
```

## Environment variables

Frontend:
- `VITE_API_URL`

Backend:
- `PORT`
- `CLIENT_URL`
- `MONGODB_URI`
- `JWT_SECRET`
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `GOOGLE_CALLBACK_URL`
- `JUDGE0_API_URL`
- `JUDGE0_API_KEY`
- `JUDGE0_API_HOST`

Do not print, commit, or send actual secret values.

## Current implementation notes

- The landing page and dashboard use a consistent neon/JetBrains Mono visual system.
- `Find Duel` is not connected to matchmaking or a real-time server.
- `server/utils/judge0.ts` supports remote C++ submission execution, but no duel routes currently expose execution or match creation.
- `FriendsPage` is placeholder UI; no friend model or routes exist.
- `HistoryPage` is placeholder UI even though `/api/match/history` and the home dashboard already consume match history.
- The match model uses `newRatingPlayer1/newRatingPlayer2`, while the match history controller accesses `ratingChange1/ratingChange2`; this mismatch should be aligned before expanding match features.
- The profile page currently infers missing rating/wins/losses fields with `any` casts; extend the shared user interface and render `/auth/me` data consistently.
