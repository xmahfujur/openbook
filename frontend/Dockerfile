FROM node:22-bookworm-slim
WORKDIR /srv
COPY package*.json ./
RUN npm ci
COPY src ./src
COPY public ./public
COPY index.html tsconfig.json vite.config.ts ./
RUN chown -R node:node /srv
USER node
EXPOSE 5173
CMD ["npm","run","dev","--","--host","0.0.0.0","--port","5173","--strictPort"]
