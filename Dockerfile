FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.js rooms.js brain.js ./
COPY brains ./brains
COPY shared ./shared
COPY public ./public
RUN mkdir build && chown node build
ENV HOST=0.0.0.0 PORT=8787
USER node
EXPOSE 8787
CMD ["node", "server.js"]
