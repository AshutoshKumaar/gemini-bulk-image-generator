import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";

const PUBLIC_DIR = path.join(process.cwd(), "public");
const MAX_BODY_BYTES = 25 * 1024 * 1024;

export function startImageServer({ imageGenerator, port }) {
  const preferredPort = port;
  let activePort = port;
  const server = http.createServer(async (request, response) => {
    try {
      if (request.method === "GET" && request.url === "/api/config") {
        sendJson(response, 200, {
          ok: true,
          model: imageGenerator.modelName,
          desktopDirectory: imageGenerator.directoryDefaults.desktopDirectory,
          picturesDirectory: imageGenerator.directoryDefaults.picturesDirectory,
          defaultOutputDirectory: imageGenerator.directoryDefaults.defaultOutputDirectory
        });
        return;
      }

      if (request.method === "GET" && request.url === "/api/health") {
        sendJson(response, 200, {
          ok: true,
          model: imageGenerator.modelName
        });
        return;
      }

      if (request.method === "POST" && request.url === "/api/generate") {
        const body = await readJsonBody(request);
        const prompt = String(body.prompt || "").trim();

        const result = await imageGenerator.generate({
          prompt,
          inputImage: normalizeInputImage(body.inputImage),
          outputDirectory: body.outputDirectory
        });

        sendJson(response, 200, {
          ok: true,
          model: imageGenerator.modelName,
          prompt: result.prompt,
          caption: result.caption,
          savedPath: result.savedPath,
          imageDataUrl: `data:${result.mimeType};base64,${result.imageBase64}`
        });
        return;
      }

      if (request.method === "POST" && request.url === "/api/generate-bulk") {
        const body = await readJsonBody(request);
        const batchResult = await imageGenerator.generateBatch({
          prompts: body.prompts,
          inputImage: normalizeInputImage(body.inputImage),
          outputDirectory: body.outputDirectory
        });

        sendJson(response, 200, {
          ok: true,
          model: imageGenerator.modelName,
          outputDirectory: batchResult.outputDirectory,
          total: batchResult.total,
          succeeded: batchResult.succeeded,
          failed: batchResult.failed,
          results: batchResult.results.map((result) =>
            result.ok
              ? {
                  ok: true,
                  index: result.index,
                  prompt: result.prompt,
                  caption: result.caption,
                  mimeType: result.mimeType,
                  savedPath: result.savedPath,
                  fileName: result.fileName,
                  imageDataUrl: `data:${result.mimeType};base64,${result.imageBase64}`
                }
              : {
                  ok: false,
                  index: result.index,
                  prompt: result.prompt,
                  error: result.error
                }
          )
        });
        return;
      }

      if (request.method === "POST" && request.url === "/api/generate-dataset") {
        const body = await readJsonBody(request);
        const datasetResult = await imageGenerator.generateDataset({
          dataset: body.dataset,
          inputImage: normalizeInputImage(body.inputImage),
          outputDirectory: body.outputDirectory
        });

        sendJson(response, 200, {
          ok: true,
          model: imageGenerator.modelName,
          outputDirectory: datasetResult.outputDirectory,
          generatedAt: datasetResult.generatedAt,
          totalEntries: datasetResult.totalEntries,
          totalImages: datasetResult.totalImages,
          succeeded: datasetResult.succeeded,
          failed: datasetResult.failed,
          entries: datasetResult.entries.map((entry) =>
            entry.ok
              ? {
                  ok: true,
                  slug: entry.slug,
                  prefix: entry.prefix,
                  outputDirectory: entry.outputDirectory,
                  total: entry.total,
                  succeeded: entry.succeeded,
                  failed: entry.failed,
                  items: entry.items
                }
              : {
                  ok: false,
                  slug: entry.slug,
                  prefix: entry.prefix,
                  error: entry.error
                }
          )
        });
        return;
      }

      if (request.method === "GET") {
        await serveStaticFile(request.url || "/", response);
        return;
      }

      sendJson(response, 404, {
        ok: false,
        error: "Route not found."
      });
    } catch (error) {
      const statusCode = error.statusCode || 500;

      sendJson(response, statusCode, {
        ok: false,
        error: error.message || "Unexpected server error."
      });
    }
  });

  server.on("error", (error) => {
    if (error.code === "EADDRINUSE") {
      activePort += 1;
      console.log(`Port ${activePort - 1} busy, trying ${activePort}...`);
      server.listen(activePort);
      return;
    }

    throw error;
  });

  server.listen(activePort, () => {
    const portLabel = activePort === preferredPort ? activePort : `${activePort} (auto-switched)`;
    console.log(`Gemini image tool running at http://localhost:${activePort}`);
    console.log(`Port: ${portLabel}`);
    console.log(`Model: ${imageGenerator.modelName}`);
  });
}

async function serveStaticFile(requestUrl, response) {
  const normalizedUrl = requestUrl === "/" ? "/index.html" : requestUrl;
  const targetPath = path.join(PUBLIC_DIR, normalizedUrl.replace(/^\/+/, ""));
  const safePath = path.resolve(targetPath);

  if (!safePath.startsWith(path.resolve(PUBLIC_DIR))) {
    throw createHttpError(403, "Access denied.");
  }

  try {
    const file = await fs.readFile(safePath);
    response.writeHead(200, {
      "Content-Type": getContentType(safePath)
    });
    response.end(file);
  } catch (error) {
    if (error.code === "ENOENT") {
      throw createHttpError(404, "File not found.");
    }

    throw error;
  }
}

function getContentType(filePath) {
  if (filePath.endsWith(".css")) {
    return "text/css; charset=utf-8";
  }

  if (filePath.endsWith(".js")) {
    return "application/javascript; charset=utf-8";
  }

  if (filePath.endsWith(".json")) {
    return "application/json; charset=utf-8";
  }

  return "text/html; charset=utf-8";
}

function normalizeInputImage(inputImage) {
  if (!inputImage) {
    return null;
  }

  if (!inputImage.data || !inputImage.mimeType) {
    throw createHttpError(400, "Uploaded image data is incomplete.");
  }

  return {
    data: String(inputImage.data),
    mimeType: String(inputImage.mimeType)
  };
}

async function readJsonBody(request) {
  const chunks = [];
  let totalLength = 0;

  for await (const chunk of request) {
    totalLength += chunk.length;

    if (totalLength > MAX_BODY_BYTES) {
      throw createHttpError(413, "Request body is too large.");
    }

    chunks.push(chunk);
  }

  try {
    const rawBody = Buffer.concat(chunks).toString("utf8");
    return rawBody ? JSON.parse(rawBody) : {};
  } catch {
    throw createHttpError(400, "Invalid JSON body.");
  }
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8"
  });
  response.end(JSON.stringify(payload));
}

function createHttpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}
