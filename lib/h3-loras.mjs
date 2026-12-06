// Keep the editable selection intact; only send active stages to the job.
export function activeLoras(rows, bypass) {
  return rows.filter((row) => row.asset_id && !row.bypassed && !bypass[row.stage])
    .map(({ stage, asset_id, weight }) => ({ stage, asset_id, weight: Number(weight) }));
}
