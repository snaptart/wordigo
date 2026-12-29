# de·find·able: API

The Express API. See the [README at the top of the repository](../README.md) for how the project is built, how to run it, the migrations and the checks.

```bash
npm install
cp .env.example .env                        # set DATABASE_URL and JWT_SECRET
npx prisma generate
npx ts-node --transpile-only src/index.ts   # http://localhost:3000
```

Every endpoint is listed in `src/routes/index.ts`. In production the same routes run as a Vercel serverless function through `../api/index.ts`, so a dependency added here must also be added to the `package.json` at the top of the repository.
