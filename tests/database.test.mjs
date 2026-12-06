import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const alice = "00000000-0000-4000-8000-000000000001",
  bob = "00000000-0000-4000-8000-000000000002";
test("database enforces ownership, queue limits, exclusive claims, and expired lease recovery", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema storage;
    create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint);
    create table storage.objects(id uuid,name text,bucket_id text);alter table storage.objects enable row level security;
    create function storage.foldername(text) returns text[] language sql immutable as $$select string_to_array($1,'/')$$;
    grant usage on schema public,auth,storage to authenticated;grant execute on function auth.uid() to authenticated;
    alter default privileges in schema public grant select,insert,update,delete on tables to authenticated;
    insert into auth.users values('${alice}'),('${bob}');`);
    let sql = await readFile(
      new URL("../supabase/migrations/001_studio.sql", import.meta.url),
      "utf8",
    );
    await db.exec(sql.replace("create extension if not exists pgcrypto;", ""));
    await db.exec(
      await readFile(
        new URL("../supabase/migrations/002_worker_roles.sql", import.meta.url),
        "utf8",
      ),
    );
    for (const migration of ["003_local_media.sql", "004_quick_render.sql"])
      await db.exec(
        await readFile(
          new URL("../supabase/migrations/" + migration, import.meta.url),
          "utf8",
        ),
      );
    await db.exec(
      `insert into assets(id,user_id,kind,name,path,size) values('${alice}','${alice}','image','Alice','${alice}/a.png',10),('${bob}','${bob}','image','Bob','${bob}/b.png',10);`,
    );
    await db.exec(`set role authenticated;set test.uid='${alice}';`);
    assert.equal((await db.query("select * from assets")).rows.length, 1);
    await assert.rejects(
      () =>
        db.query(`select enqueue_owned_job($1,'profile',$2)`, [
          bob,
          JSON.stringify({ asset_id: bob }),
        ]),
      /permission denied/,
    );
    await assert.rejects(
      () =>
        db.query(
          `insert into assets(user_id,kind,name,path,size) values($1,'image','bad',$2,10)`,
          [bob, `${bob}/bad.png`],
        ),
      /row-level security/,
    );
    await db.exec("reset role");
    await db.query(
      `insert into jobs(user_id,kind,payload) values($1,'render','{}')`,
      [bob],
    );
    const gpuClaim = (
      await db.query("select * from claim_job_for_worker($1,$2)", [
        bob,
        ["render"],
      ])
    ).rows;
    assert.equal(gpuClaim.length, 1);
    assert.equal(gpuClaim[0].kind, "render");
    assert.equal(
      (
        await db.query("select * from claim_job_for_worker($1,$2)", [
          alice,
          ["profile", "import"],
        ])
      ).rows.length,
      0,
    );
    await assert.rejects(
      () =>
        db.query("select * from claim_job_for_worker($1,$2)", [
          alice,
          ["unknown"],
        ]),
      /Invalid job kinds/,
    );
    await assert.rejects(
      () =>
        db.query(`select enqueue_owned_job($1,'profile',$2)`, [
          alice,
          JSON.stringify({ asset_id: bob }),
        ]),
      /Image not found/,
    );
    for (let i = 0; i < 12; i++)
      await db.query(`select enqueue_owned_job($1,'profile',$2)`, [
        alice,
        JSON.stringify({ asset_id: alice }),
      ]);
    await assert.rejects(
      () =>
        db.query(`select enqueue_owned_job($1,'profile',$2)`, [
          alice,
          JSON.stringify({ asset_id: alice }),
        ]),
      /Queue full/,
    );
    const first = (await db.query("select * from claim_job($1)", [alice]))
      .rows[0];
    const second = (await db.query("select * from claim_job($1)", [bob]))
      .rows[0];
    assert.notEqual(first.id, second.id);
    assert.equal(first.attempts, 1);
    await db.query(
      `update jobs set lease_until=now()-interval '1 minute' where id=$1`,
      [first.id],
    );
    const recovered = (await db.query("select * from claim_job($1)", [bob]))
      .rows[0];
    assert.equal(recovered.id, first.id);
    assert.equal(recovered.attempts, 2);
    await db.query(
      `update jobs set attempts=3,lease_until=now()-interval '1 minute' where id=$1`,
      [first.id],
    );
    await db.query("select * from claim_job($1)", [bob]);
    assert.equal(
      (await db.query("select status from jobs where id=$1", [first.id]))
        .rows[0].status,
      "failed",
    );
    const motion = "00000000-0000-4000-8000-000000000003";
    await db.query(
      "insert into assets(id,user_id,kind,name,path,size,storage) values($1,$2,'video','motion',$3,10,'local')",
      [motion, alice, alice + "/motion.mp4"],
    );
    const parent = (
      await db.query(
        "insert into jobs(user_id,kind,payload) values($1,'profile',$2) returning id",
        [
          alice,
          JSON.stringify({
            asset_id: alice,
            render_after: { motion_id: motion, mode: "animate" },
          }),
        ],
      )
    ).rows[0].id;
    await assert.rejects(
      () => db.query("select enqueue_followup_render($1)", [parent]),
      /Character not ready/,
    );
    await db.query(
      "insert into characters(id,user_id,asset_id,name,bio,appearance,visual_prompt,model) values($1,$2,$3,'Test','Test','Test','Test','test')",
      [parent, alice, alice],
    );
    const followup = (
      await db.query("select enqueue_followup_render($1) as id", [parent])
    ).rows[0].id;
    assert.equal(
      (await db.query("select enqueue_followup_render($1) as id", [parent]))
        .rows[0].id,
      followup,
    );
    assert.equal(
      (
        await db.query(
          "select count(*)::int as n from jobs where parent_job_id=$1",
          [parent],
        )
      ).rows[0].n,
      1,
    );
    await db.query(
      "update jobs set payload=jsonb_set(payload,'{render_after,motion_id}',to_jsonb($2::text)) where id=$1",
      [parent, bob],
    );
    await assert.rejects(
      () => db.query("select enqueue_followup_render($1)", [parent]),
      /Motion not found/,
    );
  } finally {
    await db.close();
  }
});
