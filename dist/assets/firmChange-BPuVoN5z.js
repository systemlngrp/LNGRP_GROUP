import{w as o}from"./index-BHdg0YBd.js";async function s(e,t){const a=await fetch("/api/firm-change",{method:"POST",headers:{...o(!1),"Content-Type":"application/json"},body:JSON.stringify({...e,newFirmId:t})}),n=await a.json().catch(()=>({}));if(!a.ok)throw new Error(n?.error||`Firm change failed (${a.status})`);return n}function i(e){const t=[e.gateEntryNo?`Gate entry: ${e.gateEntryNo}`:"",...e.mrrNos.map(a=>`MRR: ${a.transactionNo}`)].filter(Boolean);return`Moved to ${e.newFirmName}.
${t.join(`
`)}
The old numbers are kept as a note.`}export{i as f,s as r};
