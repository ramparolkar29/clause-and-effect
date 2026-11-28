FROM node:24-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

RUN npm run db:init && npm run db:seed \
 && mkdir -p .runtime/cache \
 && node -e "const r=87.5,a='2026-11-26';require('fs').writeFileSync('.runtime/cache/fx-USD-INR.json',JSON.stringify({base:'USD',rate:r,asOf:a,fetchedAt:Date.now()}))"

ENV HOST=0.0.0.0 PORT=3000 CE_MAIL=json CE_OUTBOX=/tmp/outbox CE_INBOX=0

EXPOSE 3000

CMD ["npm", "run", "serve"]
