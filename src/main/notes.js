const fs = require("fs");
const path = require("path");

/** Notes du projet : fichiers Markdown dans notes/ (versionnés, lisibles et écrits aussi par les agents). */
function dir(project) {
  return path.join(project, "notes");
}

function safeName(name) {
  const base = String(name || "")
    .replace(/\.md$/i, "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9 _-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 60);
  if (!base) throw new Error("Nom de note invalide");
  return base + ".md";
}

function resolve(project, file) {
  const full = path.join(dir(project), path.basename(String(file)));
  if (!full.toLowerCase().endsWith(".md")) throw new Error("Note invalide");
  return full;
}

function list(project) {
  const d = dir(project);
  if (!fs.existsSync(d)) return [];
  return fs
    .readdirSync(d)
    .filter((f) => f.toLowerCase().endsWith(".md"))
    .map((f) => {
      const full = path.join(d, f);
      const st = fs.statSync(full);
      const text = fs.readFileSync(full, "utf8");
      const title = (text.match(/^#\s+(.+)$/m) || [])[1] || f.replace(/\.md$/i, "").replace(/-/g, " ");
      return { file: f, title: title.trim(), updatedAt: st.mtime.toISOString(), preview: text.replace(/^#.*$/m, "").replace(/\s+/g, " ").trim().slice(0, 140) };
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function read(project, file) {
  return fs.readFileSync(resolve(project, file), "utf8");
}

function write(project, file, text) {
  const full = resolve(project, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, String(text), "utf8");
  return true;
}

function create(project, title) {
  title = String(title || "").trim() || "Nouvelle note";
  let file = safeName(title);
  let n = 2;
  while (fs.existsSync(path.join(dir(project), file))) file = safeName(`${title} ${n++}`);
  write(project, file, `# ${title}\n\n`);
  return file;
}

function remove(project, file) {
  fs.rmSync(resolve(project, file), { force: true });
  return true;
}

module.exports = { list, read, write, create, remove };
