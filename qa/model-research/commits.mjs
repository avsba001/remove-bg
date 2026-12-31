const repos = ['anudit/BiRefNet_lite-2K-ONNX','Ko033/isnet-general-use-onnx','Xenova/modnet'];
for (const repo of repos) {
  try { const r = await fetch('https://hf-mirror.com/api/models/' + repo, { signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'remove-bg-model-scan' } }); if (!r.ok) throw new Error('HTTP ' + r.status); const j = await r.json(); console.log(JSON.stringify({ repo, sha: j.sha, license: j.cardData?.license, pipeline: j.pipeline_tag, tags: j.tags?.slice(0, 8), lastModified: j.lastModified })); } catch (e) { console.log('ERR', repo, e.message); }
}