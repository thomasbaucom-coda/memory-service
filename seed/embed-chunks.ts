import "dotenv/config";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { isNull } from "drizzle-orm";
import * as schema from "../src/db/schema.js";
import { embedTexts } from "../src/lib/voyage.js";

const pool = new pg.Pool({
  connectionString:
    process.env.DATABASE_URL ||
    "postgresql://memory:memory@localhost:5433/memory_service",
});
const db = drizzle(pool, { schema });

async function embedAllChunks() {
  // Get all chunks without embeddings
  const chunks = await db
    .select({
      id: schema.memoryChunks.id,
      chunkText: schema.memoryChunks.chunkText,
      chunkContext: schema.memoryChunks.chunkContext,
    })
    .from(schema.memoryChunks)
    .where(isNull(schema.memoryChunks.embedding));

  console.log(`Found ${chunks.length} chunks without embeddings`);

  if (chunks.length === 0) {
    console.log("Nothing to embed.");
    await pool.end();
    return;
  }

  // Build texts: context + chunk text (same as the embed worker does)
  const texts = chunks.map(
    (c) => `${c.chunkContext || ""}\n${c.chunkText}`
  );

  console.log("Calling Voyage API...");
  const embeddings = await embedTexts(texts);
  console.log(`Got ${embeddings.length} embeddings (${embeddings[0].length} dimensions)`);

  // Update each chunk with its embedding
  console.log("Storing embeddings...");
  for (let i = 0; i < chunks.length; i++) {
    const embeddingStr = `[${embeddings[i].join(",")}]`;
    await pool.query(
      `UPDATE memory_chunks SET embedding = $1::vector WHERE id = $2`,
      [embeddingStr, chunks[i].id]
    );
  }

  console.log(`✓ Embedded ${chunks.length} chunks`);
  await pool.end();
}

embedAllChunks().catch((err) => {
  console.error("Embedding failed:", err);
  process.exit(1);
});
