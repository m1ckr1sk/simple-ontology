# Serves the editor's static files with nginx as a non-root user on port 8080.
# The commit this was built from, so a deploy can check the new version is the one serving.
FROM nginxinc/nginx-unprivileged:1.29-alpine AS version
ARG VERSION=local
RUN echo "$VERSION" > /tmp/version.txt

FROM nginxinc/nginx-unprivileged:1.29-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html app.js model.js style.css aerospacemetal.json /usr/share/nginx/html/
COPY lib/ /usr/share/nginx/html/lib/
COPY --from=version /tmp/version.txt /usr/share/nginx/html/
EXPOSE 8080
