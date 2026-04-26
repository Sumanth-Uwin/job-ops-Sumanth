// Debug: check what file paths are stored in the DB for the latex resume
import { getSetting } from "../src/server/repositories/settings";
import { listLatexResumeRecords, getLatexResumeRecord } from "../src/server/repositories/latex-resumes";

const records = await listLatexResumeRecords();
console.log(`Found ${records.length} latex resume records:`);
for (const r of records) {
  console.log(`\n  ID: ${r.id}`);
  console.log(`  Name: ${r.name}`);
  console.log(`  EntryFile: ${r.entryFile}`);
  console.log(`  FileCount: ${r.fileCount}`);

  const full = await getLatexResumeRecord(r.id);
  if (full) {
    console.log(`  Files stored in DB:`);
    for (const f of full.files) {
      console.log(`    path="${f.path}" content_length=${f.content.length}`);
    }
  }
}
