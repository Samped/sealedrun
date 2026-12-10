FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json server.ts ./
RUN npm ci --omit=dev && npm cache clean --force
USER node
EXPOSE 4100
CMD ["node", "--experimental-strip-types", "server.ts"]
