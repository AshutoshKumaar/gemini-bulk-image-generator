import fs from "node:fs/promises";
import dotenv from "dotenv";
import { createGeminiImageGenerator, DEFAULT_IMAGE_MODEL } from "./src/gemini-image.js";
import { startImageServer } from "./src/server.js";

dotenv.config({ quiet: true });

const apiKey = process.env.GEMINI_API_KEY;
const modelName = process.env.GEMINI_IMAGE_MODEL || DEFAULT_IMAGE_MODEL;
const port = Number(process.env.PORT) || 3000;

if (!apiKey) {
  console.error("Missing GEMINI_API_KEY in .env");
  process.exit(1);
}

const imageGenerator = createGeminiImageGenerator({
  apiKey,
  modelName,
  workspaceRoot: process.cwd()
});

const cliOptions = parseCliOptions(process.argv.slice(2));

if (cliOptions.help) {
  printHelp();
  process.exit(0);
}

if (cliOptions.prompt || cliOptions.promptFile || cliOptions.datasetFile) {
  await runCli(cliOptions);
} else {
  startImageServer({
    imageGenerator,
    port
  });
}

async function runCli(options) {
  try {
    if (options.datasetFile) {
      const dataset = JSON.parse(await fs.readFile(options.datasetFile, "utf8"));
      const result = await imageGenerator.generateDataset({
        dataset,
        outputDirectory: options.outputDirectory
      });

      console.log(`Model: ${imageGenerator.modelName}`);
      console.log(`Saved to: ${result.outputDirectory}`);
      console.log(`Entries: ${result.totalEntries}`);
      console.log(`Images generated: ${result.succeeded}/${result.totalImages}`);

      for (const entry of result.entries) {
        if (!entry.ok) {
          console.log(`ERR ${entry.slug} -> ${entry.error}`);
          continue;
        }

        console.log(
          `OK  ${entry.slug} -> ${entry.succeeded}/${entry.total} images, manifest: ${entry.outputDirectory}\\manifest.json`
        );
      }

      return;
    }

    const prompts = options.promptFile
      ? await fs.readFile(options.promptFile, "utf8")
      : options.prompt;
    const result = await imageGenerator.generateBatch({
      prompts,
      outputDirectory: options.outputDirectory
    });

    console.log(`Model: ${imageGenerator.modelName}`);
    console.log(`Saved to: ${result.outputDirectory}`);
    console.log(`Generated: ${result.succeeded}/${result.total}`);

    for (const item of result.results) {
      if (item.ok) {
        console.log(`OK  ${item.index}. ${item.savedPath}`);
      } else {
        console.log(`ERR ${item.index}. ${item.prompt} -> ${item.error}`);
      }
    }
  } catch (error) {
    console.error("Bulk image generation failed.");
    console.error(error.message);
    process.exit(1);
  }
}

function parseCliOptions(args) {
  const options = {
    help: false,
    prompt: "",
    promptFile: "",
    datasetFile: "",
    outputDirectory: process.env.GEMINI_OUTPUT_DIRECTORY || ""
  };

  for (let index = 0; index < args.length; index += 1) {
    const current = args[index];

    if (current === "--help" || current === "-h") {
      options.help = true;
      continue;
    }

    if (current === "--file" && args[index + 1]) {
      options.promptFile = args[index + 1];
      index += 1;
      continue;
    }

    if (current.startsWith("--file=")) {
      options.promptFile = current.slice("--file=".length);
      continue;
    }

    if (current === "--dataset" && args[index + 1]) {
      options.datasetFile = args[index + 1];
      index += 1;
      continue;
    }

    if (current.startsWith("--dataset=")) {
      options.datasetFile = current.slice("--dataset=".length);
      continue;
    }

    if (current === "--output" && args[index + 1]) {
      options.outputDirectory = args[index + 1];
      index += 1;
      continue;
    }

    if (current.startsWith("--output=")) {
      options.outputDirectory = current.slice("--output=".length);
      continue;
    }

    options.prompt = [options.prompt, current].filter(Boolean).join(" ");
  }

  return options;
}

function printHelp() {
  console.log("Gemini Bulk Image Tool");
  console.log("Start browser tool: npm start");
  console.log("Single prompt CLI: node index.js \"A red fox in watercolor style\"");
  console.log("Bulk prompts file: node index.js --file prompts.txt");
  console.log("Dataset JSON file: node index.js --dataset dataset.json");
  console.log("Custom output dir: node index.js --dataset dataset.json --output \"C:\\\\Users\\\\User\\\\Pictures\\\\Batch\"");
}
