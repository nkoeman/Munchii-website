FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY admin ./admin
RUN npm run build

FROM node:24-alpine AS admin-api
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
USER node
EXPOSE 3000
CMD ["node", "server/index.js"]

FROM nginx:1.27-alpine AS web
COPY nginx.conf /etc/nginx/conf.d/default.conf
# Copy only public assets; never serve source, configuration or credential files.
COPY *.html site.css favicon.svg og-image.png og-image.svg robots.txt sitemap.xml /usr/share/nginx/html/
COPY assets /usr/share/nginx/html/assets
COPY admin/index.html admin/admin.css /usr/share/nginx/html/admin/
COPY --from=build /app/dist/admin.js /usr/share/nginx/html/admin/admin.js
