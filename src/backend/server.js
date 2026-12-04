import { createServer } from "node:http";

const server = createServer((_request, response) => {
  response.writeHead(404);
  response.end();
});

server.listen(Number(process.env.PORT || 9001));
