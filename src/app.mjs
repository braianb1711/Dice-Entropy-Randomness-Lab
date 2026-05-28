import {
  bitsForChoices,
  chooseIndex,
  countRolls,
  estimateEntropyBits,
  exportPool as exportPoolData,
  extractEntropy,
  formatBigIntCompact,
  generateInteger,
  importPool as importPoolData,
  parseBigIntStrict,
  parseIsoDateAsUtcDay,
  parseItems,
  parseRolls,
  requiredRollsForBits,
  seedBytesFromAudit,
  summarizePool,
  utcDayToIso
} from "./core.mjs";

const STORAGE_KEY = "dice-entropy-pool-v1";

const state = {
  pool: loadPool(),
  results: [],
  history: [],
  lastAudit: null
};

const nodes = {
  poolSummary: document.querySelector("#poolSummary"),
  poolWarning: document.querySelector("#poolWarning"),
  dieSides: document.querySelector("#dieSides"),
  rollInput: document.querySelector("#rollInput"),
  addRolls: document.querySelector("#addRolls"),
  sampleRolls: document.querySelector("#sampleRolls"),
  clearPool: document.querySelector("#clearPool"),
  meterBar: document.querySelector("#meterBar"),
  rollCount: document.querySelector("#rollCount"),
  entropyBits: document.querySelector("#entropyBits"),
  seedBytes: document.querySelector("#seedBytes"),
  poolGrade: document.querySelector("#poolGrade"),
  sessionCount: document.querySelector("#sessionCount"),
  longestRun: document.querySelector("#longestRun"),
  bitsPerRoll: document.querySelector("#bitsPerRoll"),
  rollsTo128: document.querySelector("#rollsTo128"),
  faceChart: document.querySelector("#faceChart"),
  latestSession: document.querySelector("#latestSession"),
  sessionList: document.querySelector("#sessionList"),
  exportPool: document.querySelector("#exportPool"),
  importPool: document.querySelector("#importPool"),
  modeSelect: document.querySelector("#modeSelect"),
  modeFields: document.querySelector("#modeFields"),
  domainSize: document.querySelector("#domainSize"),
  domainBits: document.querySelector("#domainBits"),
  suggestedRolls: document.querySelector("#suggestedRolls"),
  batchCount: document.querySelector("#batchCount"),
  allowBatch: document.querySelector("#allowBatch"),
  keepPool: document.querySelector("#keepPool"),
  generate: document.querySelector("#generate"),
  resultOutput: document.querySelector("#resultOutput"),
  historyList: document.querySelector("#historyList"),
  clearHistory: document.querySelector("#clearHistory"),
  auditOutput: document.querySelector("#auditOutput"),
  exportTxt: document.querySelector("#exportTxt"),
  exportJson: document.querySelector("#exportJson"),
  copyAudit: document.querySelector("#copyAudit"),
  poolDialog: document.querySelector("#poolDialog"),
  dialogTitle: document.querySelector("#dialogTitle"),
  poolText: document.querySelector("#poolText"),
  dialogApply: document.querySelector("#dialogApply")
};

const plugins = [
  {
    id: "number",
    label: "Number",
    render() {
      return `
        <label class="field"><span>Minimum</span><input id="numberMin" inputmode="numeric" value="1" /></label>
        <label class="field"><span>Maximum</span><input id="numberMax" inputmode="numeric" value="100" /></label>
      `;
    },
    stats() {
      const min = readBigIntOrNull("#numberMin");
      const max = readBigIntOrNull("#numberMax");
      if (min === null || max === null || min > max) {
        return null;
      }
      const domain = max - min + 1n;
      return { domain, bits: bitsForChoices(domain), note: "inclusive integer range" };
    },
    async generate(seedBytes, index) {
      const min = parseBigIntStrict(document.querySelector("#numberMin").value, "Minimum");
      const max = parseBigIntStrict(document.querySelector("#numberMax").value, "Maximum");
      const generated = await generateInteger(seedBytes, min, max, `plugin:number:item:${index}`);
      return { value: generated.value, audit: generated.audit };
    }
  },
  {
    id: "word",
    label: "Word",
    render() {
      return `
        <label class="field"><span>Wordlist</span><textarea id="wordList" rows="7" spellcheck="false" placeholder="apple&#10;bridge&#10;carbon&#10;delta"></textarea></label>
        <label class="check-row"><input id="bip39Mode" type="checkbox" /><span>BIP39-compatible mode: require exactly 2048 words.</span></label>
      `;
    },
    stats() {
      const items = parseItems(document.querySelector("#wordList")?.value || "");
      const domain = BigInt(Math.max(0, items.length));
      return domain > 0n ? { domain, bits: bitsForChoices(domain), note: "uniform word index" } : null;
    },
    async generate(seedBytes, index) {
      const items = parseItems(document.querySelector("#wordList").value);
      const bip39 = document.querySelector("#bip39Mode").checked;
      if (bip39 && items.length !== 2048) {
        throw new Error(`BIP39 mode requires exactly 2048 words. Current list has ${items.length}.`);
      }
      const picked = await chooseIndex(seedBytes, items.length, `plugin:word:item:${index}`);
      return { value: items[picked.index], audit: picked.audit };
    }
  },
  {
    id: "date",
    label: "Date",
    render() {
      return `
        <label class="field"><span>Start date</span><input id="dateStart" type="date" value="2000-01-01" /></label>
        <label class="field"><span>End date</span><input id="dateEnd" type="date" value="2030-12-31" /></label>
      `;
    },
    stats() {
      try {
        const start = parseIsoDateAsUtcDay(document.querySelector("#dateStart")?.value || "", "Start date");
        const end = parseIsoDateAsUtcDay(document.querySelector("#dateEnd")?.value || "", "End date");
        if (start > end) {
          return null;
        }
        const domain = end - start + 1n;
        return { domain, bits: bitsForChoices(domain), note: "uniform UTC calendar day" };
      } catch {
        return null;
      }
    },
    async generate(seedBytes, index) {
      const start = parseIsoDateAsUtcDay(document.querySelector("#dateStart").value, "Start date");
      const end = parseIsoDateAsUtcDay(document.querySelector("#dateEnd").value, "End date");
      const generated = await generateInteger(seedBytes, start, end, `plugin:date:item:${index}`);
      return { value: utcDayToIso(BigInt(generated.value)), audit: generated.audit };
    }
  },
  {
    id: "picker",
    label: "Picker",
    render() {
      return `
        <label class="field"><span>Choices</span><textarea id="choiceList" rows="7" spellcheck="false" placeholder="ramen&#10;tacos&#10;sushi&#10;pizza"></textarea></label>
      `;
    },
    stats() {
      const items = parseItems(document.querySelector("#choiceList")?.value || "");
      const domain = BigInt(Math.max(0, items.length));
      return domain > 0n ? { domain, bits: bitsForChoices(domain), note: "uniform list index" } : null;
    },
    async generate(seedBytes, index) {
      const items = parseItems(document.querySelector("#choiceList").value);
      const picked = await chooseIndex(seedBytes, items.length, `plugin:picker:item:${index}`);
      return { value: items[picked.index], audit: picked.audit };
    }
  },
  {
    id: "weighted",
    label: "Weighted Pick",
    render() {
      return `
        <label class="field"><span>Weighted choices</span><textarea id="weightedList" rows="7" spellcheck="false" placeholder="quiet cafe | 3&#10;street tacos | 8&#10;ramen | 5"></textarea></label>
      `;
    },
    stats() {
      try {
        const parsed = parseWeightedItems(document.querySelector("#weightedList")?.value || "");
        return parsed.total > 0n ? { domain: parsed.total, bits: bitsForChoices(parsed.total), note: "integer weight interval" } : null;
      } catch {
        return null;
      }
    },
    async generate(seedBytes, index) {
      const parsed = parseWeightedItems(document.querySelector("#weightedList").value);
      const generated = await generateInteger(seedBytes, 0n, parsed.total - 1n, `plugin:weighted:item:${index}`);
      const target = BigInt(generated.value);
      let cursor = 0n;
      for (const item of parsed.items) {
        cursor += item.weight;
        if (target < cursor) {
          return { value: `${item.label} (${item.weight.toString()} weight)`, audit: generated.audit };
        }
      }
      throw new Error("Weighted selection fell outside the weight table.");
    }
  },
  {
    id: "shuffle",
    label: "Shuffle",
    render() {
      return `
        <label class="field"><span>Items to shuffle</span><textarea id="shuffleList" rows="7" spellcheck="false" placeholder="first task&#10;second task&#10;third task"></textarea></label>
      `;
    },
    stats() {
      const items = parseItems(document.querySelector("#shuffleList")?.value || "");
      if (items.length === 0) {
        return null;
      }
      return {
        domain: factorialBigInt(items.length),
        bits: log2Factorial(items.length),
        note: "uniform Fisher-Yates permutation"
      };
    },
    async generate(seedBytes, index) {
      const items = parseItems(document.querySelector("#shuffleList").value);
      if (items.length < 2) {
        throw new Error("Shuffle requires at least two items.");
      }
      const working = [...items];
      const audits = [];
      for (let i = working.length - 1; i > 0; i -= 1) {
        const picked = await chooseIndex(seedBytes, i + 1, `plugin:shuffle:item:${index}:swap:${i}`);
        audits.push(picked.audit);
        [working[i], working[picked.index]] = [working[picked.index], working[i]];
      }
      return { value: working.map((item, position) => `${position + 1}. ${item}`).join("\n"), audit: { label: "shuffle", swaps: audits } };
    }
  },
  {
    id: "coin",
    label: "Coin Sequence",
    render() {
      return `
        <label class="field"><span>Flip count</span><input id="coinCount" type="number" min="1" max="256" value="16" /></label>
        <label class="field"><span>Heads label</span><input id="headsLabel" value="heads" /></label>
        <label class="field"><span>Tails label</span><input id="tailsLabel" value="tails" /></label>
      `;
    },
    stats() {
      const count = readNumberOrNull("#coinCount");
      if (count === null || count < 1 || count > 256) {
        return null;
      }
      return { domain: 1n << BigInt(count), bits: count, note: `${count} binary decisions` };
    },
    async generate(seedBytes, index) {
      const count = readRequiredInteger("#coinCount", "Flip count", 1, 256);
      const heads = document.querySelector("#headsLabel").value.trim() || "heads";
      const tails = document.querySelector("#tailsLabel").value.trim() || "tails";
      const output = [];
      const audits = [];
      for (let flip = 0; flip < count; flip += 1) {
        const picked = await chooseIndex(seedBytes, 2, `plugin:coin:item:${index}:flip:${flip}`);
        audits.push(picked.audit);
        output.push(picked.index === 0 ? heads : tails);
      }
      return { value: output.join(" "), audit: { label: "coin-sequence", flips: audits } };
    }
  },
  {
    id: "hex",
    label: "Hex Token",
    render() {
      return `
        <label class="field"><span>Token bytes</span><input id="hexBytes" type="number" min="1" max="64" value="16" /></label>
        <p class="inline-note">The token is deterministic expansion from dice entropy. Its real security is capped by the dice entropy collected.</p>
      `;
    },
    stats() {
      const bytes = readNumberOrNull("#hexBytes");
      if (bytes === null || bytes < 1 || bytes > 64) {
        return null;
      }
      return { domain: 1n << BigInt(bytes * 8), bits: bytes * 8, note: "fixed-width hex token" };
    },
    async generate(seedBytes, index) {
      const bytes = readRequiredInteger("#hexBytes", "Token bytes", 1, 64);
      const max = (1n << BigInt(bytes * 8)) - 1n;
      const generated = await generateInteger(seedBytes, 0n, max, `plugin:hex:item:${index}`);
      return { value: BigInt(generated.value).toString(16).padStart(bytes * 2, "0"), audit: generated.audit };
    }
  },
  {
  id: "password",
  label: "Password",

  render() {
    return `
      <label class="field">
        <span>Password length</span>
        <input id="pwLength" type="number" min="4" max="128" value="24" />
      </label>

      <label class="field">
        <span>Character set</span>
        <textarea id="pwCharset" rows="3">abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()-_=+</textarea>
      </label>
    `;
  },

  stats() {
    const length = Number(document.querySelector("#pwLength")?.value);
    const charset = document.querySelector("#pwCharset")?.value || "";
    if (!length || charset.length === 0) return null;

    return {
      domain: BigInt(charset.length) ** BigInt(length),
      bits: length * Math.log2(charset.length),
      note: "password space"
    };
  },

  async generate(seedBytes, index) {
    const length = Number(document.querySelector("#pwLength").value);
    const charset = document.querySelector("#pwCharset").value;

    let result = "";

    for (let i = 0; i < length; i++) {
      const picked = await chooseIndex(
        seedBytes,
        charset.length,
        `plugin:password:${index}:${i}`
      );
      result += charset[picked.index];
    }

    return { value: result, audit: { label: "password" } };
  }
}
];

function registerPlugins() {
  nodes.modeSelect.innerHTML = plugins.map((plugin) => `<option value="${plugin.id}">${plugin.label}</option>`).join("");
  nodes.modeSelect.addEventListener("change", () => {
    renderModeFields();
    renderModeStats();
  });
  nodes.modeFields.addEventListener("input", renderModeStats);
  nodes.modeFields.addEventListener("change", renderModeStats);
  renderModeFields();
  renderModeStats();
}

function renderModeFields() {
  const plugin = currentPlugin();
  nodes.modeFields.innerHTML = plugin.render();
}

function currentPlugin() {
  return plugins.find((plugin) => plugin.id === nodes.modeSelect.value) || plugins[0];
}

function renderModeStats() {
  const plugin = currentPlugin();
  const stats = plugin.stats?.();
  if (!stats) {
    nodes.domainSize.textContent = "--";
    nodes.domainBits.textContent = "--";
    nodes.suggestedRolls.textContent = "add inputs";
    return;
  }

  const bits = stats.bits;
  const targetBits = Math.max(bits + 16, 32);
  nodes.domainSize.textContent = formatBigIntCompact(stats.domain);
  nodes.domainBits.textContent = `${bits.toFixed(2)} bits`;
  nodes.suggestedRolls.textContent = `${requiredRollsForBits(targetBits, 6)} d6 / ${requiredRollsForBits(targetBits, 20)} d20`;
}

function parseWeightedItems(input) {
  const items = input
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [labelPart, weightPart] = line.includes("|") ? line.split("|") : line.split(",");
      const label = labelPart?.trim();
      const weightText = weightPart?.trim();
      if (!label || !/^\d+$/.test(weightText || "")) {
        throw new Error("Weighted choices must use lines like: ramen | 5");
      }
      const weight = BigInt(weightText);
      if (weight <= 0n) {
        throw new Error("Weights must be positive integers.");
      }
      return { label, weight };
    });
  if (items.length === 0) {
    throw new Error("Enter at least one weighted choice.");
  }
  return {
    items,
    total: items.reduce((sum, item) => sum + item.weight, 0n)
  };
}

function readBigIntOrNull(selector) {
  try {
    return parseBigIntStrict(document.querySelector(selector)?.value || "", "Value");
  } catch {
    return null;
  }
}

function readNumberOrNull(selector) {
  const value = Number(document.querySelector(selector)?.value);
  return Number.isSafeInteger(value) ? value : null;
}

function readRequiredInteger(selector, label, min, max) {
  const value = readNumberOrNull(selector);
  if (value === null || value < min || value > max) {
    throw new Error(`${label} must be from ${min} to ${max}.`);
  }
  return value;
}

function factorialBigInt(count) {
  let value = 1n;
  for (let factor = 2; factor <= count; factor += 1) {
    value *= BigInt(factor);
  }
  return value;
}

function log2Factorial(count) {
  let bits = 0;
  for (let factor = 2; factor <= count; factor += 1) {
    bits += Math.log2(factor);
  }
  return bits;
}

nodes.addRolls.addEventListener("click", async () => {
  try {
    const sides = Number(nodes.dieSides.value);
    const rolls = parseRolls(nodes.rollInput.value, sides);
    state.pool.push({ sides, rolls });
    nodes.rollInput.value = "";
    savePool();
    await refreshDashboard();
    renderModeStats();
  } catch (error) {
    showError(error);
  }
});

nodes.sampleRolls.addEventListener("click", () => {
  nodes.rollInput.value = "3 6 1 2 5 4 6 2 1 5 3 4 2 6 6 1 5 2 4 3 1 6 5 2 3 4 1 5 6 2 4 1 3 6 5 2 1 4 6 3";
});

nodes.clearPool.addEventListener("click", async () => {
  state.pool = [];
  state.results = [];
  state.lastAudit = null;
  savePool();
  nodes.resultOutput.textContent = "No result yet.";
  await refreshDashboard();
  renderModeStats();
});

nodes.generate.addEventListener("click", async () => {
  try {
    const count = Number(nodes.batchCount.value);
    if (!Number.isSafeInteger(count) || count < 1 || count > 100) {
      throw new Error("Batch count must be from 1 to 100.");
    }
    if (count > 1 && !nodes.allowBatch.checked) {
      throw new Error("Batch output derives several values from the same dice entropy. Check the batch consent box first.");
    }

    const entropyAudit = await extractEntropy(state.pool);
    if (entropyAudit.rejected || entropyAudit.seedHex === "") {
      state.lastAudit = { entropy: entropyAudit, outputs: [] };
      renderAudit();
      throw new Error("Insufficient accepted seed bytes. Add more physical dice rolls.");
    }

    const seedBytes = seedBytesFromAudit(entropyAudit);
    const plugin = currentPlugin();
    const outputs = [];
    for (let index = 0; index < count; index += 1) {
      outputs.push(await plugin.generate(seedBytes, index));
    }

    state.results = outputs.map((output) => output.value);
    state.lastAudit = { entropy: entropyAudit, mode: plugin.id, outputs };
    nodes.resultOutput.textContent = state.results.join("\n");
    state.history.unshift({
      mode: plugin.label,
      results: [...state.results],
      seedHash: entropyAudit.seedHashHex,
      rollCount: entropyAudit.rollCount,
      bits: entropyAudit.estimatedBits
    });
    state.history = state.history.slice(0, 12);
    renderHistory();
    renderAudit();

    if (!nodes.keepPool.checked) {
      state.pool = [];
      savePool();
      await refreshDashboard();
    }
    renderModeStats();
  } catch (error) {
    showError(error);
  }
});

nodes.clearHistory.addEventListener("click", () => {
  state.history = [];
  renderHistory();
});

nodes.exportPool.addEventListener("click", () => openPoolDialog("Export Entropy Pool", exportPoolData(state.pool), false));
nodes.importPool.addEventListener("click", () => openPoolDialog("Import Entropy Pool", "", true));

nodes.exportTxt.addEventListener("click", () => downloadText("dice-results.txt", state.results.join("\n") || "No result yet."));
nodes.exportJson.addEventListener("click", () => {
  downloadText("dice-results.json", JSON.stringify({ results: state.results, audit: state.lastAudit }, null, 2));
});

nodes.copyAudit.addEventListener("click", async () => {
  await navigator.clipboard.writeText(nodes.auditOutput.textContent);
  nodes.copyAudit.textContent = "Copied";
  setTimeout(() => {
    nodes.copyAudit.textContent = "Copy Audit";
  }, 1200);
});

function openPoolDialog(title, text, canApply) {
  nodes.dialogTitle.textContent = title;
  nodes.poolText.value = text;
  nodes.dialogApply.style.display = canApply ? "" : "none";
  nodes.dialogApply.onclick = async (event) => {
    event.preventDefault();
    try {
      state.pool = importPoolData(nodes.poolText.value);
      savePool();
      nodes.poolDialog.close();
      await refreshDashboard();
    } catch (error) {
      showError(error);
    }
  };
  nodes.poolDialog.showModal();
}

async function refreshDashboard() {
  const summary = summarizePool(state.pool);
  const rollCount = summary.rollCount;
  const bits = summary.estimatedBits;
  const usableBytes = summary.usableSeedBytes;
  const meter = Math.min(100, (bits / 128) * 100);

  nodes.rollCount.textContent = String(rollCount);
  nodes.entropyBits.textContent = `${bits.toFixed(2)} bits`;
  nodes.seedBytes.textContent = `${usableBytes} byte${usableBytes === 1 ? "" : "s"}`;
  nodes.sessionCount.textContent = String(summary.sessionCount);
  nodes.longestRun.textContent = String(summary.longestRun);
  nodes.bitsPerRoll.textContent = summary.bitsPerRoll.toFixed(2);
  nodes.rollsTo128.textContent = `${Math.max(0, requiredRollsForBits(128 + 16 - bits, 6))} d6 rolls`;
  nodes.meterBar.style.width = `${meter}%`;
  nodes.poolGrade.textContent = bits >= 256 ? "excellent" : bits >= 128 ? "strong" : bits >= 64 ? "warming" : "cold";
  renderFaceChart(summary);
  renderSessions();

  if (rollCount === 0) {
    nodes.poolSummary.textContent = "No rolls collected";
    nodes.poolWarning.textContent = "Enter physical dice rolls to begin.";
  } else if (usableBytes < 16) {
    nodes.poolSummary.textContent = `${rollCount} roll${rollCount === 1 ? "" : "s"} in pool`;
    nodes.poolWarning.textContent = "Usable seed is low. Keep rolling for stronger output.";
  } else {
    nodes.poolSummary.textContent = `${rollCount} rolls, ${usableBytes} usable seed bytes`;
    nodes.poolWarning.textContent = "Ready for deterministic generation from dice entropy.";
  }

  if (rollCount > 0) {
    try {
      state.lastAudit = { entropy: await extractEntropy(state.pool), outputs: state.lastAudit?.outputs || [] };
      renderAudit();
    } catch {
      renderAudit();
    }
  } else {
    nodes.auditOutput.textContent = "Audit data appears after entropy is collected or a result is generated.";
  }
}

function renderFaceChart(summary) {
  if (summary.faceCounts.length === 0) {
    nodes.faceChart.innerHTML = `<p class="empty-note">No face distribution yet.</p>`;
    return;
  }

  nodes.faceChart.innerHTML = summary.faceCounts
    .map((group) => {
      const max = Math.max(1, ...group.counts);
      const bars = group.counts
        .map((count, index) => {
          const width = Math.max(4, (count / max) * 100);
          return `
            <div class="face-row">
              <span>d${group.sides}:${index + 1}</span>
              <div><i style="width: ${width}%"></i></div>
              <b>${count}</b>
            </div>
          `;
        })
        .join("");
      return `<section><strong>d${group.sides} face counts</strong>${bars}</section>`;
    })
    .join("");
}

function renderSessions() {
  if (state.pool.length === 0) {
    nodes.latestSession.textContent = "none";
    nodes.sessionList.innerHTML = `<p class="empty-note">No sessions collected.</p>`;
    return;
  }

  const latest = state.pool[state.pool.length - 1];
  nodes.latestSession.textContent = `d${latest.sides}, ${latest.rolls.length} rolls`;
  nodes.sessionList.innerHTML = state.pool
    .map((session, index) => `
      <div class="session-row">
        <strong>#${index + 1} d${session.sides}</strong>
        <span>${session.rolls.length} rolls</span>
        <code>${session.rolls.slice(0, 14).join(" ")}${session.rolls.length > 14 ? " ..." : ""}</code>
      </div>
    `)
    .join("");
}

function renderHistory() {
  if (state.history.length === 0) {
    nodes.historyList.textContent = "No generated values yet.";
    return;
  }

  nodes.historyList.innerHTML = state.history
    .map((entry, index) => `
      <article class="history-item">
        <div>
          <strong>${entry.mode}</strong>
          <span>${entry.rollCount} rolls / ${entry.bits.toFixed(2)} bits</span>
        </div>
        <code>${entry.seedHash.slice(0, 18)}...</code>
        <pre>${entry.results.join("\n")}</pre>
      </article>
    `)
    .join("");
}

function renderAudit() {
  if (!state.lastAudit) {
    nodes.auditOutput.textContent = "Audit data appears after entropy is collected or a result is generated.";
    return;
  }
  nodes.auditOutput.textContent = JSON.stringify(state.lastAudit, null, 2);
}

function showError(error) {
  nodes.resultOutput.textContent = error instanceof Error ? error.message : String(error);
}

function downloadText(filename, text) {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function loadPool() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored ? importPoolData(stored) : [];
  } catch {
    return [];
  }
}

function savePool() {
  localStorage.setItem(STORAGE_KEY, exportPoolData(state.pool));
}

registerPlugins();
renderHistory();
await refreshDashboard();
