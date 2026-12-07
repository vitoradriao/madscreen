// Compara capturas do app com os PNGs de referência; nunca substitui uma captura ausente.
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const reference = path.join(root, "docs/design/redesign/telas");
const captures = path.resolve(process.argv[2] ?? "artifacts/fidelidade/capturas");
const output = path.resolve(process.argv[3] ?? "artifacts/fidelidade/comparacoes");
if (process.argv.length > 4) throw Error("Uso: node tools/ui/compare-fidelity.mjs [capturas] [saída]");
await mkdir(output, { recursive: true });

function run(binary, args) {
  const result = spawnSync(binary, args, { encoding: "utf8", windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(`${binary}: ${result.stderr}`);
  return result.stdout + result.stderr;
}
function size(file) {
  const data = JSON.parse(run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", file]));
  const stream = data.streams?.[0];
  if (!stream?.width || !stream?.height) throw Error(`Imagem inválida: ${file}`);
  return [stream.width, stream.height];
}

const files = (await readdir(reference)).filter(name => /^\d\d-.*\.png$/.test(name)).sort();
const listed = new Set(await readdir(captures));
// O manifesto impede que uma captura antiga passe por atual após falha no meio da execução.
const manifest = listed.has("manifest.json") ? JSON.parse(await readFile(path.join(captures, "manifest.json"), "utf8")) : null;
const available = manifest ? new Set(manifest.captures.filter(name => listed.has(name))) : listed;
const results = [];
for (const name of files) {
  const ref = path.join(reference, name), shot = path.join(captures, name);
  if (!available.has(name)) { results.push({ tela: name, status: "ausente" }); continue; }
  const [width, height] = size(ref), dimensions = size(shot);
  if (dimensions[0] !== width || dimensions[1] !== height) {
    results.push({ tela: name, status: "tamanho diferente", referencia: [width, height], captura: dimensions });
    continue;
  }
  const folder = path.join(output, name.slice(0, 2));
  await mkdir(folder, { recursive: true });
  const inputs = ["-hide_banner", "-y", "-i", ref, "-i", shot];
  run("ffmpeg", [...inputs, "-filter_complex", "[0:v][1:v]hstack=inputs=2", "-frames:v", "1", path.join(folder, "lado-a-lado.png")]);
  run("ffmpeg", [...inputs, "-filter_complex", "[0:v][1:v]blend=all_mode=difference", "-frames:v", "1", path.join(folder, "diferenca.png")]);
  const text = run("ffmpeg", [...inputs, "-filter_complex", "[0:v]format=yuv444p[a];[1:v]format=yuv444p[b];[a][b]ssim", "-frames:v", "1", "-f", "null", "-"]);
  const ssim = Number(text.match(/All:([0-9.]+)/)?.[1]);
  if (!Number.isFinite(ssim)) throw Error(`SSIM indisponível: ${name}`);
  const limitation = manifest?.partial?.[name];
  results.push({ tela: name, status: limitation ? "parcial" : "comparada", ssim, ...(limitation ? { limitacao: limitation } : {}) });
}
await writeFile(path.join(output, "ssim.json"), JSON.stringify(results, null, 2) + "\n");
// A tela 02 é uma prancha com dois cartões; o aceite compara cada formulário com o cartão dele.
const ticket = path.join(reference, "02-entrar-sem-discord.png");
for (const part of [
  { id: "02-criar-cartao", capture: "02-criar-cartao.png", crop: "458:573:99:99", folder: "criar" },
  { id: "02-chave-cartao", capture: "02-chave-cartao.png", crop: "458:588:613:99", folder: "chave" },
]) {
  const shot = path.join(captures, part.capture);
  if (!listed.has(part.capture)) { results.push({ tela: part.id, status: "ausente" }); continue; }
  const [w, h, x, y] = part.crop.split(":").map(Number);
  const folder = path.join(output, "02");
  await mkdir(folder, { recursive: true });
  const scaled = `[0:v]crop=${w}:${h}:${x}:${y}[a];[1:v]scale=${w}:${h}[b]`;
  run("ffmpeg", ["-hide_banner", "-y", "-i", ticket, "-i", shot, "-filter_complex", `${scaled};[a][b]hstack=inputs=2`, "-frames:v", "1", path.join(folder, `${part.folder}-lado-a-lado.png`)]);
  run("ffmpeg", ["-hide_banner", "-y", "-i", ticket, "-i", shot, "-filter_complex", `${scaled};[a][b]blend=all_mode=difference`, "-frames:v", "1", path.join(folder, `${part.folder}-diferenca.png`)]);
  const text = run("ffmpeg", ["-hide_banner", "-y", "-i", ticket, "-i", shot, "-filter_complex", `${scaled};[a]format=yuv444p[aa];[b]format=yuv444p[bb];[aa][bb]ssim`, "-frames:v", "1", "-f", "null", "-"]);
  const ssim = Number(text.match(/All:([0-9.]+)/)?.[1]);
  if (!Number.isFinite(ssim)) throw Error(`SSIM indisponível: ${part.id}`);
  results.push({ tela: part.id, status: "comparada", ssim });
}
for (const row of results) console.log(`${row.tela}: ${row.status}${row.ssim === undefined ? "" : `, SSIM ${row.ssim}`}`);
if (results.some(row => row.status !== "comparada" || row.ssim < 0.92)) process.exitCode = 1;
