import { context, failure } from "@/lib/server";
import { db as database } from "@/lib/local-db.mjs";
import { starters } from "@/lib/starters";
export async function GET(request: Request) {
  try {
    const {db,user}=await context(request);
    const assets=database.prepare(`SELECT a.*, j.kind AS job_kind, EXISTS(SELECT 1 FROM media_trash t WHERE t.asset_id=a.id AND t.user_id=a.user_id) AS trashed,
      COALESCE(NULLIF(m.source_url,''), CASE WHEN j.kind='import' THEN json_extract(j.payload,'$.url') END) AS source_url,
      COALESCE(m.trigger_words,'') AS trigger_words, m.default_weight AS default_weight, COALESCE(m.lora_type,'') AS lora_type
      FROM assets a LEFT JOIN jobs j ON j.id=a.id AND j.user_id=a.user_id
      LEFT JOIN lora_metadata m ON m.id=a.id AND m.user_id=a.user_id
      WHERE a.user_id=? ORDER BY a.created_at DESC`).all(user.id).map(({source_url,job_kind,...a})=>({
      ...a,source_url:a.kind === "lora" ? source_url : undefined,generated:typeof job_kind === "string" && ["render", "h3", "video_caption"].includes(job_kind),
      example:starters.find(s=>a.kind==="video"?s.video===source_url:a.kind==="image"&&s.image===source_url)?.id
    }));
    const jobs = db.query("jobs", { user_id: user.id }, { order: "created_at DESC", limit: 60 })
      .map((job) => job.kind === "video_caption" ? { ...job, payload: { asset_id: job.payload.asset_id } } : job);
    return Response.json({characters:db.query("characters",{user_id:user.id},{order:"created_at DESC"}),assets,generations:db.query("generations",{user_id:user.id},{order:"created_at DESC"}),jobs});
  }catch(e){return failure(e)}
}
