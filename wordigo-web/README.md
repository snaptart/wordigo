# de·find·able: web app

The React app. See the [README at the top of the repository](../README.md) for how the project is built, how to run it and how to check it.

```bash
npm install
VITE_API_URL=http://localhost:3000/api npm run dev   # http://localhost:5173
npm run build                                        # type-check and build into dist/
npm run lint
```

In production the app and the API share an origin, so `VITE_API_URL` is `/api` (`.env.production`).
