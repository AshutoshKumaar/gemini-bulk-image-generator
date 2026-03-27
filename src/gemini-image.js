import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { GoogleGenerativeAI } from "@google/generative-ai";

export const DEFAULT_IMAGE_MODEL = "gemini-3.1-flash-image-preview";

const DEFAULT_OUTPUT_FOLDER_NAME = "Gemini Bulk Images";

export function getOutputDirectoryDefaults() {
  const homeDirectory = os.homedir();
  const desktopDirectory = path.join(homeDirectory, "Desktop");
  const picturesDirectory = path.join(homeDirectory, "Pictures");

  return {
    desktopDirectory,
    picturesDirectory,
    defaultOutputDirectory: path.join(picturesDirectory, DEFAULT_OUTPUT_FOLDER_NAME)
  };
}

export function createGeminiImageGenerator({ apiKey, modelName, workspaceRoot }) {
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: modelName
  });
  const directoryDefaults = getOutputDirectoryDefaults();

  return {
    modelName,
    directoryDefaults,
    async generate({ prompt, inputImage, outputDirectory, sequence = 1 }) {
      return generateSingle({
        prompt,
        inputImage,
        outputDirectory,
        sequence
      });
    },
    async generateBatch({ prompts, inputImage, outputDirectory }) {
      const cleanPrompts = normalizePrompts(prompts);

      if (cleanPrompts.length === 0) {
        throw new Error("Add at least one prompt.");
      }

      const resolvedOutputDirectory = resolveOutputDirectory(
        workspaceRoot,
        outputDirectory,
        directoryDefaults.defaultOutputDirectory
      );
      const results = [];

      for (const [index, prompt] of cleanPrompts.entries()) {
        try {
          const result = await generateSingle({
            prompt,
            inputImage,
            outputDirectory: resolvedOutputDirectory,
            sequence: index + 1
          });

          results.push({
            ok: true,
            index: index + 1,
            ...result
          });
        } catch (error) {
          results.push({
            ok: false,
            index: index + 1,
            prompt,
            error: error.message
          });
        }
      }

      const succeeded = results.filter((result) => result.ok).length;

      return {
        outputDirectory: resolvedOutputDirectory,
        total: cleanPrompts.length,
        succeeded,
        failed: cleanPrompts.length - succeeded,
        results
      };
    },
    async generateDataset({ dataset, inputImage, outputDirectory }) {
      const datasetItems = normalizeDataset(dataset);

      if (datasetItems.length === 0) {
        throw new Error("Dataset is empty.");
      }

      const resolvedOutputDirectory = resolveOutputDirectory(
        workspaceRoot,
        outputDirectory,
        directoryDefaults.defaultOutputDirectory
      );

      await fs.mkdir(resolvedOutputDirectory, { recursive: true });

      const entries = [];
      let succeeded = 0;
      let failed = 0;

      for (const [entryIndex, rawItem] of datasetItems.entries()) {
        const slug = slugifySegment(rawItem.slug || `entry-${entryIndex + 1}`);
        const prefix = slugifySegment(rawItem.prefix || slug);
        const promptGroups = extractPromptGroups(rawItem);
        const slugDirectory = path.join(resolvedOutputDirectory, slug);
        const generatedItems = [];

        await fs.mkdir(slugDirectory, { recursive: true });

        if (promptGroups.length === 0) {
          entries.push({
            ok: false,
            slug,
            prefix,
            error: "No *_prompts arrays found in this dataset item."
          });
          failed += 1;
          continue;
        }

        for (const group of promptGroups) {
          for (const [promptIndex, prompt] of group.prompts.entries()) {
            const fileNameStem = `${prefix}-${group.name}-${String(promptIndex + 1).padStart(2, "0")}`;

            try {
              const result = await generateSingle({
                prompt,
                inputImage,
                outputDirectory: slugDirectory,
                sequence: promptIndex + 1,
                fileNameStem
              });

              generatedItems.push({
                ok: true,
                group: group.name,
                index: promptIndex + 1,
                prompt,
                savedPath: result.savedPath,
                fileName: result.fileName,
                caption: result.caption
              });
              succeeded += 1;
            } catch (error) {
              generatedItems.push({
                ok: false,
                group: group.name,
                index: promptIndex + 1,
                prompt,
                error: error.message
              });
              failed += 1;
            }
          }
        }

        const manifest = {
          slug,
          prefix,
          outputDirectory: slugDirectory,
          generatedAt: new Date().toISOString(),
          items: generatedItems
        };

        await fs.writeFile(
          path.join(slugDirectory, "manifest.json"),
          JSON.stringify(manifest, null, 2),
          "utf8"
        );

        entries.push({
          ok: generatedItems.some((item) => item.ok),
          slug,
          prefix,
          outputDirectory: slugDirectory,
          total: generatedItems.length,
          succeeded: generatedItems.filter((item) => item.ok).length,
          failed: generatedItems.filter((item) => !item.ok).length,
          items: generatedItems
        });
      }

      const summary = {
        outputDirectory: resolvedOutputDirectory,
        generatedAt: new Date().toISOString(),
        entries,
        totalEntries: datasetItems.length,
        totalImages: succeeded + failed,
        succeeded,
        failed
      };

      await fs.writeFile(
        path.join(resolvedOutputDirectory, "dataset-summary.json"),
        JSON.stringify(summary, null, 2),
        "utf8"
      );

      return summary;
    }
  };

  async function generateSingle({
    prompt,
    inputImage,
    outputDirectory,
    sequence,
    fileNameStem
  }) {
    const cleanPrompt = String(prompt || "").trim();

    if (!cleanPrompt) {
      throw new Error("Prompt is required.");
    }

    const resolvedOutputDirectory = resolveOutputDirectory(
      workspaceRoot,
      outputDirectory,
      directoryDefaults.defaultOutputDirectory
    );
    const parts = [{ text: cleanPrompt }];

    if (inputImage?.data && inputImage?.mimeType) {
      parts.push({
        inlineData: {
          data: inputImage.data,
          mimeType: inputImage.mimeType
        }
      });
    }

    const result = await model.generateContent({
      contents: [
        {
          role: "user",
          parts
        }
      ]
    });

    const responseParts = result.response.candidates?.[0]?.content?.parts ?? [];
    const imagePart = responseParts.find((part) => part.inlineData);
    const caption = responseParts
      .filter((part) => part.text)
      .map((part) => part.text.trim())
      .filter(Boolean)
      .join("\n");

    if (!imagePart?.inlineData?.data || !imagePart.inlineData.mimeType) {
      throw new Error("Gemini did not return an image for this prompt.");
    }

    const extension = mimeTypeToExtension(imagePart.inlineData.mimeType);
    const fileName = buildFileName(cleanPrompt, extension, sequence, fileNameStem);
    const absoluteOutputPath = path.join(resolvedOutputDirectory, fileName);
    const imageBuffer = Buffer.from(imagePart.inlineData.data, "base64");

    await fs.mkdir(resolvedOutputDirectory, { recursive: true });
    await fs.writeFile(absoluteOutputPath, imageBuffer);

    return {
      prompt: cleanPrompt,
      caption,
      mimeType: imagePart.inlineData.mimeType,
      imageBase64: imagePart.inlineData.data,
      savedPath: path.normalize(absoluteOutputPath),
      fileName
    };
  }
}

function normalizePrompts(prompts) {
  const promptList = Array.isArray(prompts) ? prompts : String(prompts || "").split(/\r?\n/);

  return promptList.map((prompt) => String(prompt).trim()).filter(Boolean);
}

function normalizeDataset(dataset) {
  if (Array.isArray(dataset)) {
    return dataset;
  }

  if (dataset && typeof dataset === "object") {
    return [dataset];
  }

  return [];
}

function resolveOutputDirectory(workspaceRoot, outputDirectory, fallbackDirectory) {
  const requestedDirectory = String(outputDirectory || "").trim() || fallbackDirectory;

  if (path.isAbsolute(requestedDirectory)) {
    return path.normalize(requestedDirectory);
  }

  return path.resolve(workspaceRoot, requestedDirectory);
}

function buildFileName(prompt, extension, sequence, fileNameStem) {
  if (fileNameStem) {
    return `${slugifySegment(fileNameStem)}.${extension}`;
  }

  const slug = slugifySegment(prompt).slice(0, 48);
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const safeSlug = slug || "generated-image";
  const order = String(sequence).padStart(3, "0");

  return `${order}-${safeSlug}-${timestamp}.${extension}`;
}

function extractPromptGroups(item) {
  return Object.entries(item)
    .filter(([key, value]) => key.endsWith("_prompts") && Array.isArray(value))
    .map(([key, value]) => ({
      name: slugifySegment(key.replace(/_prompts$/, "")),
      prompts: value.map((prompt) => String(prompt).trim()).filter(Boolean)
    }))
    .filter((group) => group.prompts.length > 0);
}

function slugifySegment(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function mimeTypeToExtension(mimeType) {
  switch (mimeType) {
    case "image/jpeg":
      return "jpg";
    case "image/webp":
      return "webp";
    case "image/png":
    default:
      return "png";
  }
}
