const form = document.querySelector("#generate-form");
const promptsInput = document.querySelector("#prompts");
const promptCount = document.querySelector("#prompt-count");
const datasetJsonInput = document.querySelector("#dataset-json");
const datasetStats = document.querySelector("#dataset-stats");
const datasetFileInput = document.querySelector("#dataset-file");
const datasetFileName = document.querySelector("#dataset-file-name");
const outputDirectoryInput = document.querySelector("#output-directory");
const imageInput = document.querySelector("#image-input");
const imageName = document.querySelector("#image-name");
const generateButton = document.querySelector("#generate-button");
const modelBadge = document.querySelector("#model-badge");
const modeHint = document.querySelector("#mode-hint");
const status = document.querySelector("#status");
const summaryTitle = document.querySelector("#summary-title");
const emptyState = document.querySelector("#empty-state");
const summaryPanel = document.querySelector("#summary-panel");
const savedFolder = document.querySelector("#saved-folder");
const summaryText = document.querySelector("#summary-text");
const resultsGrid = document.querySelector("#results-grid");
const fillButtons = document.querySelectorAll("[data-fill]");
const modeButtons = document.querySelectorAll("[data-mode]");
const promptsSection = document.querySelector("#prompts-section");
const datasetSection = document.querySelector("#dataset-section");

let activeMode = "dataset";
let uploadedImage = null;
let directoryConfig = {
  defaultOutputDirectory: "",
  desktopDirectory: "",
  picturesDirectory: ""
};

await loadConfig();
updatePromptCount();
updateDatasetStats();
applyMode();

promptsInput.addEventListener("input", updatePromptCount);
datasetJsonInput.addEventListener("input", updateDatasetStats);

modeButtons.forEach((button) => {
  button.addEventListener("click", () => {
    activeMode = button.dataset.mode;
    applyMode();
  });
});

fillButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const key = button.dataset.fill;

    if (key === "default") {
      outputDirectoryInput.value = directoryConfig.defaultOutputDirectory;
    }

    if (key === "desktop") {
      outputDirectoryInput.value = directoryConfig.desktopDirectory;
    }

    if (key === "pictures") {
      outputDirectoryInput.value = directoryConfig.picturesDirectory;
    }
  });
});

datasetFileInput.addEventListener("change", async (event) => {
  const [file] = event.target.files;

  if (!file) {
    datasetFileName.textContent = "No JSON file selected";
    return;
  }

  const text = await file.text();
  datasetJsonInput.value = text;
  datasetFileName.textContent = file.name;
  updateDatasetStats();
});

imageInput.addEventListener("change", async (event) => {
  const [file] = event.target.files;

  if (!file) {
    uploadedImage = null;
    imageName.textContent = "No image selected";
    return;
  }

  uploadedImage = await fileToBase64(file);
  imageName.textContent = file.name;
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  const outputDirectory = outputDirectoryInput.value.trim();

  if (!outputDirectory) {
    setStatus("Enter a save folder path.", true);
    return;
  }

  try {
    if (activeMode === "dataset") {
      const dataset = parseDatasetJson(datasetJsonInput.value);

      toggleLoading(true);
      setStatus(`Generating dataset entries...`, false);
      summaryTitle.textContent = "Generating your dataset";

      const response = await fetch("/api/generate-dataset", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          dataset,
          outputDirectory,
          inputImage: uploadedImage
        })
      });

      const data = await response.json();

      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Dataset generation failed.");
      }

      renderDataset(data);
      setStatus("Dataset completed", false);
      return;
    }

    const prompts = promptsInput.value.trim();
    const promptTotal = countPrompts(prompts);

    if (promptTotal === 0) {
      setStatus("Add at least one prompt.", true);
      return;
    }

    toggleLoading(true);
    setStatus(`Generating ${promptTotal} image(s)...`, false);
    summaryTitle.textContent = "Generating your batch";

    const response = await fetch("/api/generate-bulk", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        prompts,
        outputDirectory,
        inputImage: uploadedImage
      })
    });

    const data = await response.json();

    if (!response.ok || !data.ok) {
      throw new Error(data.error || "Batch generation failed.");
    }

    renderBatch(data);
    setStatus("Batch completed", false);
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    toggleLoading(false);
  }
});

async function loadConfig() {
  try {
    const response = await fetch("/api/config");
    const data = await response.json();

    if (!response.ok || !data.ok) {
      throw new Error("Failed to load config.");
    }

    directoryConfig = {
      defaultOutputDirectory: data.defaultOutputDirectory,
      desktopDirectory: data.desktopDirectory,
      picturesDirectory: data.picturesDirectory
    };

    outputDirectoryInput.value = data.defaultOutputDirectory;
    modelBadge.textContent = data.model;
  } catch (error) {
    modelBadge.textContent = "Model unavailable";
    setStatus(error.message, true);
  }
}

function applyMode() {
  const isDatasetMode = activeMode === "dataset";

  datasetSection.classList.toggle("hidden", !isDatasetMode);
  promptsSection.classList.toggle("hidden", isDatasetMode);

  generateButton.textContent = isDatasetMode ? "Generate dataset" : "Generate batch";
  modeHint.textContent = isDatasetMode
    ? "Slug folders + manifest output"
    : "One prompt = one image";

  modeButtons.forEach((button) => {
    const isActive = button.dataset.mode === activeMode;
    button.classList.toggle("active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });
}

function renderBatch(data) {
  emptyState.classList.add("hidden");
  summaryPanel.classList.remove("hidden");
  resultsGrid.classList.remove("hidden");

  savedFolder.textContent = data.outputDirectory;
  summaryText.textContent = `${data.succeeded} success, ${data.failed} failed, total ${data.total}`;
  summaryTitle.textContent = data.failed
    ? "Batch finished with a few errors"
    : "Batch finished successfully";

  resultsGrid.innerHTML = data.results.map(renderPromptResultCard).join("");
}

function renderDataset(data) {
  emptyState.classList.add("hidden");
  summaryPanel.classList.remove("hidden");
  resultsGrid.classList.remove("hidden");

  savedFolder.textContent = data.outputDirectory;
  summaryText.textContent =
    `${data.succeeded} image success, ${data.failed} image failed, ` +
    `${data.totalEntries} slug entries`;
  summaryTitle.textContent = data.failed
    ? "Dataset finished with a few errors"
    : "Dataset finished successfully";

  resultsGrid.innerHTML = data.entries.map(renderDatasetEntryCard).join("");
}

function renderPromptResultCard(result) {
  if (!result.ok) {
    return `
      <article class="gallery-card failed">
        <div class="gallery-copy">
          <p class="card-label">Prompt ${result.index}</p>
          <h3>${escapeHtml(result.prompt)}</h3>
          <p class="error-copy">${escapeHtml(result.error)}</p>
        </div>
      </article>
    `;
  }

  const downloadName = getFileName(result.savedPath);

  return `
    <article class="gallery-card">
      <img src="${result.imageDataUrl}" alt="${escapeHtml(result.prompt)}" />
      <div class="gallery-copy">
        <p class="card-label">Prompt ${result.index}</p>
        <h3>${escapeHtml(result.prompt)}</h3>
        <p>${escapeHtml(result.caption || "Image generated successfully.")}</p>
        <p class="path-copy">${escapeHtml(result.savedPath)}</p>
        <a class="download-link" href="${result.imageDataUrl}" download="${escapeHtml(downloadName)}">
          Download
        </a>
      </div>
    </article>
  `;
}

function renderDatasetEntryCard(entry) {
  if (!entry.ok) {
    return `
      <article class="gallery-card failed dataset-card">
        <div class="gallery-copy">
          <p class="card-label">Slug</p>
          <h3>${escapeHtml(entry.slug)}</h3>
          <p class="error-copy">${escapeHtml(entry.error)}</p>
        </div>
      </article>
    `;
  }

  return `
    <article class="gallery-card dataset-card">
      <div class="gallery-copy">
        <p class="card-label">${escapeHtml(entry.prefix)}</p>
        <h3>${escapeHtml(entry.slug)}</h3>
        <p>${entry.succeeded} success, ${entry.failed} failed, total ${entry.total}</p>
        <p class="path-copy">${escapeHtml(entry.outputDirectory)}</p>
        <div class="dataset-items">
          ${entry.items.map(renderDatasetItem).join("")}
        </div>
      </div>
    </article>
  `;
}

function renderDatasetItem(item) {
  if (!item.ok) {
    return `
      <div class="dataset-item failed">
        <strong>${escapeHtml(item.group)} ${item.index}</strong>
        <span>${escapeHtml(item.error)}</span>
      </div>
    `;
  }

  return `
    <div class="dataset-item">
      <strong>${escapeHtml(item.fileName)}</strong>
      <span>${escapeHtml(item.savedPath)}</span>
    </div>
  `;
}

function updatePromptCount() {
  const total = countPrompts(promptsInput.value);
  promptCount.textContent = `${total} prompt${total === 1 ? "" : "s"} detected`;
}

function updateDatasetStats() {
  const rawJson = datasetJsonInput.value.trim();

  if (!rawJson) {
    datasetStats.textContent = "0 entries detected";
    return;
  }

  try {
    const parsed = JSON.parse(rawJson);
    const entries = Array.isArray(parsed) ? parsed.length : 1;
    datasetStats.textContent = `${entries} entr${entries === 1 ? "y" : "ies"} detected`;
  } catch {
    datasetStats.textContent = "Invalid JSON";
  }
}

function countPrompts(value) {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean).length;
}

function parseDatasetJson(rawJson) {
  const cleanJson = rawJson.trim();

  if (!cleanJson) {
    throw new Error("Paste dataset JSON or upload a JSON file.");
  }

  try {
    return JSON.parse(cleanJson);
  } catch {
    throw new Error("Dataset JSON is invalid.");
  }
}

function getFileName(filePath) {
  return filePath.split(/[\\/]/).pop() || "generated-image.png";
}

function setStatus(message, isError) {
  status.textContent = message;
  status.classList.toggle("error", isError);
}

function toggleLoading(isLoading) {
  generateButton.disabled = isLoading;
  generateButton.textContent = isLoading
    ? activeMode === "dataset"
      ? "Generating..."
      : "Generating..."
    : activeMode === "dataset"
      ? "Generate dataset"
      : "Generate batch";
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      const [, data] = String(reader.result).split(",", 2);

      resolve({
        data,
        mimeType: file.type
      });
    };

    reader.onerror = () => reject(new Error("Failed to read the selected image."));
    reader.readAsDataURL(file);
  });
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}
