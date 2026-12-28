FROM node:24-bookworm-slim
WORKDIR /app
COPY LICENSE README.md README.en.md ./
COPY hub/core.mjs hub/server.mjs ./hub/
COPY hub/ui/ ./hub/ui/
USER node
ENV FILECHECK_SOURCE=/source FILECHECK_TARGET=/backup FILECHECK_HOME=/state
EXPOSE 8080
CMD ["node", "hub/server.mjs"]
