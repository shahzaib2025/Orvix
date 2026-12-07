// Explicit Banglish work requests; keep casual uses and negated instructions out.
export function banglishResearch(text:string):boolean {
  if (/\b(?:khujo|khojo|search|research)\s+na\b|(?:করো|খুঁজো|সার্চ)\s*না\b/i.test(text)) return false;
  return /\b(?:khujo|khojo|khunjo|khoj\s+niye|data\s+niye|research|bistarito)\b/i.test(text) ||
    /\b(?:somporke|niye)\s+(?:khujo|khojo|khoj|research|bistarito|detels|details|janao|tothyo|tottho)\b/i.test(text);
}
// Standalone Bangla/Banglish/ASR-shortened continuations meaning "আর / আরও"
// (more information / go deeper on the active topic).
export function moreInfoFollowup(text:string):boolean {
  const cleaned = text
    .replace(/^(?:(?:reply|respond|answer)\s+in\s+(?:english|bangla|bengali)|বাংলায়\s+উত্তর\s+দাও|বাংলায়\s+উত্তর\s+দাও)[.!।:,]?\s*/i, "")
    .replace(/[.!?।,…\s]+$/g, "")
    .trim();
  if (!cleaned) return false;
  if (/^(?:r+|ar|aro|aaro|আর|আরো|আরও)$/i.test(cleaned)) return true;
  if (/^(?:আর(?:ো|ও)?(?:\s+(?:কি|কী|কিছু|তথ্য|বিস্তারিত|ডিটেইলস|বল(?:ো|ুন)|জানা(?:ও|ন)|দেখ(?:ো|ুন)|দাও|নিয়ে|নিয়ে|কোনো|কোনও)){1,4}|(?:বিস্তারিত|ডিটেইলস)(?:\s+(?:বল(?:ো|ুন)|জানা(?:ও|ন)|দাও|দেখ(?:ো|ুন)))?)$/i.test(cleaned)) return true;
  if (/^(?:(?:ar|aro|aaro)\s+(?:ki|ki\s+ki|kichu|kisu|tothyo|tottho|details|bistarito|bolo|bolun|janao|janan|dekho|dekhun|dao)|(?:aro|more)\s+(?:details|info|information|bolo|bolun)|details\s*(?:bolo|bolun|dao|janao)?|bistarito(?:\s+(?:bolo|bolun|janao|dao))?)$/i.test(cleaned)) return true;
  return /^(?:tell me more|more(?: info(?:rmation)?| details?)?|go deeper|elaborate(?:\s+on\s+(?:that|this|it))?|explain\s+(?:further|more|in\s+detail)|what\s+else(?:\s+about\s+(?:it|that|this))?|anything\s+else(?:\s+on\s+(?:it|that|this))?)$/i.test(cleaned);
}
export function windowCorrection(text:string):boolean {
  return /^(?:hoy\s+nai|hoye\s+ni|kaj\s+hoy\s+nai|didn['’]?t work|not done|হয় নাই|হয় নাই|হয়নি|হয়নি)[.!?। ]*$/i.test(text.trim());
}
export function workspaceCorrection(text:string):boolean {
  return /^(?:tmr|tomar|your|তোমার)\s+(?:workspace|ওয়ার্কস্পেস|ওয়ার্কস্পেস)[.!?। ]*$/i.test(text.trim());
}
export function allWindowRequest(text:string):boolean {
  return /(?:\ball\b|\bevery\b|\bs[ho]*ob\b|সব(?:গুলো|গুলা)?|সকল).{0,45}(?:windows?|apps?|applications?|উইন্ডো|অ্যাপ|এপ)/i.test(text) && /minimi[sz]e|maximi[sz]e|restore|মিনিমাইজ|ম্যাক্সিমাইজ/i.test(text);
}
export function substantiveReply(text:string):boolean { return /[\p{L}\p{N}]/u.test(text); }
export function verifyWindowSet(targets:{handle:number;action:string}[], result:Record<string,unknown>) {
  const observation=(result.observation || {}) as Record<string,unknown>;
  const windows=observation.windows;
  if(result.status!=='ok'||!Array.isArray(windows))return {verified:false,remaining:targets.map(t=>t.handle),unavailable:true};
  const remaining=targets.filter(t=>!windows.some(w=>Number(w.handle)===t.handle && (t.action==='focus'?w.foreground===true:w.state===(t.action==='minimize'?'minimized':t.action==='maximize'?'maximized':'normal')))).map(t=>t.handle);
  return {verified:targets.length>0&&!remaining.length,remaining,unavailable:false};
}
