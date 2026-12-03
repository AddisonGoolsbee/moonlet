FROM node:24-alpine
WORKDIR /app
COPY package.json server.js rooms.js ./
COPY shared ./shared
COPY public ./public
ENV HOST=0.0.0.0 PORT=8787
USER node
EXPOSE 8787
CMD ["node", "server.js"]
