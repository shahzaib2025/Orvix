import { banglishResearch, windowCorrection, moreInfoFollowup } from "./fastTaskContinuity";
import { isWeatherRequest } from './fastWeather';
export type FastRoute = "conversation" | "local_fact" | "lookup" | "planning" | "action" | "clarification";
export function routeFastRequest(text:string, pendingWork=false, hasResearchTopic=false):FastRoute {
  const value=text.trim().replace(/(?:\s*['"‘’“”`]+\s*)+$/g,"").trim();
  if (isWeatherRequest(value)) return 'lookup';
  if ((pendingWork || hasResearchTopic) && moreInfoFollowup(value)) return 'lookup';
  if (moreInfoFollowup(value) && /^(?:বিস্তারিত|ডিটেইলস|আর(?:ো|ও)\s*(?:বিস্তারিত|তথ্য|জানা)|tell me more|more\s+(?:info|details)|go deeper|elaborate)/i.test(value)) return 'lookup';
  if (banglishResearch(value)) return "lookup";
  if (/\b(?:gpt|openai|gemini|google)\b/i.test(value) && /\b(?:leaks?|rumou?rs?|updates?|ashtese|ashche|upcoming)\b|ফাঁস|আপডেট|আসছে|গুজব/i.test(value)) return 'lookup';
  if (pendingWork && windowCorrection(value)) return "lookup";
  if (/\b(?:minimize|maximize|restore|resize)\b|মিনিমাইজ|ম্যাক্সিমাইজ/i.test(value)) return "action";
  if (/^(?:please\s+)?compare\b|তুলনা\s*(?:কর|করে)/i.test(value)) return "lookup";
  // Capability explanations do not need a browser/PC lookup just because they name a tool.
  if (/^(?:what can you do|how can you help|(?:explain|tell me) (?:your|the) (?:capabilities|limitations)|can you (?:use|control|access) (?:a |the |my )?(?:browser|computer|desktop|screen))[?.! ]*$/i.test(value)) return "conversation";
  if(/(?:\b(?:what(?:'s| is)? (?:the )?time|current time|time now|time\s+(?:koto|kota|in|at)|k[oou]?[tth]+a?\s*b[aou]?[jz][aeo]?|kota bje)\b|(?<![\p{L}\p{N}])(?:ক(?:য়|য়)টা|কটা|কতটা)\s*(?:বাজে|সম[য়য়])|কত বাজে|এখন.*সম[য়য়]|कितना बजे|कितने बजे)/iu.test(value))return "local_fact";
  // Fast path: creative writing, stories, and plain concept questions need no tools, so they must not hit the work path.
  if(/^(?:please\s+)?(?:write|create|make|compose|tell)\s+(?:me\s+)?(?:a|an|some)\s+(?:short\s+)?(?:poem|story|joke|essay|song|haiku|riddle|paragraph|caption)\b/i.test(value) || /\b(?:story|golpo)\b.{0,24}\b(?:bolo|bolun|shonao|shunan|likho)\b|গল্প.{0,24}(?:বলো|বলুন|শোনাও|শোনান)/iu.test(value))return "conversation";
  if (/^(?:আমি\s+)?(?:(?:একটু\s+)?আগে\s+কী\s+(?:বলেছিলাম|জানতে\s+চে[য়য়]েছিলাম)|কী\s+জিজ্ঞেস\s+করেছিলাম)\b/u.test(value) || /^(?:what\s+did\s+i\s+(?:just\s+)?(?:say|ask)|what\s+was\s+i\s+(?:saying|asking))\b/i.test(value)) return "conversation";
  if(/^(?:what(?:'s| is| are| was)|(?:what|which)\s+(?:type|kind|sort)\s+of|why|how (?:does|do|is)|explain|define|meaning of)\b/i.test(value)&&!/\b(?:latest|letest|current|recent|news|happened|background|biography|weather|forecast|price|pricing|today|now|my|desktop|screen|computer|laptop|battery|clipboard|tabs?|browser|folder|search|research)\b|আবহাও|দাম|সার্চ/i.test(value))return "conversation";
  const requestedPlan=/\b(?:plan|planning|schedule|timetable|step[- ]by[- ]step|minute[- ]by[- ]minute|routine|itinerary|recipe|checklist)\b|ধাপে ধাপে|পরিকল্পনা|সময়সূচি|সময়সূচি|রুটিন/i.test(value);
  if (/গান.{0,35}(?:ছাড়ো|ছাড়ো|চালাও|বাজাও|চালিয়ে দাও|চালিয়ে দাও)|\b(?:gaan|gan)\b.{0,35}\b(?:chalao|bajao|charo|chharo|play)\b/i.test(value)) return "action";
  const actionProbe=value.replace(/\b(?:what|which|same|this|that|another|different|blood|data|file)\s+types?\b|\btypes?\s+of\b|\bopen[- ]source\b|\bin\s+the\s+long\s+run\b|\bclose\s+to\b|\bplay(?:s|ed|ing)?\s+(?:a|an|the)\s+(?:role|part)\b/gi," ");
  const explicitSideEffect=/\b(?:remind me|set (?:a )?reminder|add (?:it )?to (?:my )?calendar|schedule (?:a |the )?(?:meeting|appointment|event|reminder)|(?:meeting|appointment|event|reminder) (?:on|in) (?:my )?calendar|open|close|play|pause|resume|stop|click|type|save|delete|send|upload|download|install|run|launch|focus|monitor|copy)\b|খুলে দাও|বন্ধ করে|চালু কর|পজ কর|থামাও|মুছে দাও|পাঠিয়ে দাও|পাঠিয়ে দাও|গানটা চালাও|\b(?:yt|youtube)\b/i.test(actionProbe);
  if(requestedPlan&&!explicitSideEffect)return "planning";
  if(explicitSideEffect||/\b(?:write|create)\s+(?:a |the )?(?:file|folder|document|reminder|calendar event)\b|খুল|বন্ধ কর|লিখে (?:ফাইল|দাও)|মুছ|(?<![\p{L}\p{N}])তৈরি কর(?:ো|ুন)?(?=$|[\s।.!?,])|তৈরি করে\s+দাও/iu.test(actionProbe))return "action";
  if(/(?:^|\s)(?:dekho|dekhen|dekhe dekho|khuje|khunje)(?:\s|[।.!?,]|$)|দেখো|দেখুন|খোঁজ|खोज|देखो|देखिए|सर्च|रिसर्च/i.test(value))return "lookup";
  // Romanized school-book references ("physics boi class 10 7th chapter e ki ase?")
  // are book lookups, not small talk. An explicit open/close verb still wins.
  if(!/\b(?:open|kholo|kholun|khol|khulo|khulun|khul|bondho|bandho)\b|খুল|বন্ধ কর/i.test(value) &&
    /\b(?:boi|boite|boier|boita|boigulo|textbook|text\s?book|nctb)\b|\b\d{1,2}(?:st|nd|rd|th)\s+(?:chapter|odhyay|odhay|adhay)\b|\b(?:chapter|odhyay|odhay|adhay)\s*\d{1,2}\b|\b(?:class|clas)\s*(?:9|10|nine|ten)\b/i.test(value))return "lookup";
  if(/\b(?:search|research|latest|letest|current|recent|news|happened|background|biography|tell me (?:more )?about|weather|forecast|desktop|files?|folder|browser|tabs?|screen|computer|laptop|battery|clipboard|books?|models?|price|pricing|prayer|nctb|syllabus|curriculum|chapter\s*\d+|details|elaborate)\b|\bwho\s+(?:is|was)\s+(?!(?:this|that|it|speaking|calling|talking|there)\b)|^(?!(?:tumi|ami|apni|se|tui|eta|ota|ora|tara|ini|uni|ke|kemon|তুমি|আমি|আপনি|সে|তুই|এটা|ওটা|উনি|কেমন)\b)[\p{L}\p{N}.'-]+(?:\s+[\p{L}\p{N}.'-]+){0,4}\s+(?:ke|কে)\s*[?।!]*$|(?:সম্পর্কে|নিয়ে|নিয়ে)\s*(?:রিসার্চ|রিচার্স|গবেষণা|তথ্য|বিস্তারিত|ডিটেইলস|জানাও|বল(?:ো|ুন)?|খুঁজ|খোঁজ)|আবহাও|সময়সূচ|সময়সূচ|নামাজ|ডেস্কটপ|ফাইল|ব্রাউজার|ট্যাব|স্ক্রিন|বই|পাঠ্যবই|এনসিটিবি|অধ্যায়|অধ্যায়|সিলেবাস|কারিকুলাম|পদার্থবিজ্ঞান|রসায়ন|রসায়ন|জীববিজ্ঞান|উচ্চতর\s+গণিত|তথ্য\s+ও\s+যোগাযোগ\s+প্রযুক্তি|মডেল|সার্চ|রিসার্চ|রিচার্স|খুঁজ|গবেষণা|বিস্তারিত|ডিটেইলস|জীবনী|পটভূমি|পরিচ(?:য়|য়)|দাম/iu.test(value))return "lookup";
  if(pendingWork&&/previous|earlier|these|those|same|আগের|এগুলোর|শেষ|আরও|তারপর/i.test(value))return "lookup";
  if(pendingWork&&/^(?:yes|ok|okay|continue|again|then|do it|\?|হ্যাঁ|আচ্ছা|আবার|তারপর|কি হলো)[.!?। ]*$/i.test(value))return "action";
  if(/^(?:\?|what do you mean|মানে|কি বললে)[?। ]*$/i.test(value))return "clarification";
  return "conversation";
}
export function fastClockContext(text:string, now=new Date()):{zone:string;text:string} {
  const explicit=text.match(/\b(?:[A-Za-z_]+\/[A-Za-z_]+(?:\/[A-Za-z_]+)?)\b/)?.[0];
  const places:[RegExp,string][]=[[/bangladesh|dhaka|বাংলাদেশ|ঢাকা/i,"Asia/Dhaka"],[/india|kolkata|delhi|ভারত/i,"Asia/Kolkata"],[/london|uk|লন্ডন/i,"Europe/London"],[/new york|নিউ ইয়র্ক/i,"America/New_York"],[/tokyo|japan/i,"Asia/Tokyo"],[/dubai/i,"Asia/Dubai"],[/paris|france/i,"Europe/Paris"],[/sydney/i,"Australia/Sydney"],[/los angeles/i,"America/Los_Angeles"],[/singapore/i,"Asia/Singapore"],[/utc|gmt/i,"UTC"]];
  const cityZones=(Intl as unknown as {supportedValuesOf?:(kind:string)=>string[]}).supportedValuesOf?.("timeZone")||[];
  const city=cityZones.find(zone=>{const name=zone.split('/').at(-1)!.replace(/_/g,' ');return name.length>=4&&new RegExp('\\b'+name+'\\b','i').test(text);});
  const known=explicit||places.find(([pattern])=>pattern.test(text))?.[1]||city;
  const requestedPlace=/\b(?:time\s+(?:in|at)|(?:in|at)\s+)([a-z][a-z ]+)/i.exec(text)?.[1]||/([a-z][a-z ]+)\s+er\s+(?:kota|koyta|time)/i.exec(text)?.[1];
  if(requestedPlace&&!known)return {zone:"unknown",text:"The requested place's timezone is unresolved. Ask which city or IANA timezone the user means; do not substitute Bangladesh time."};
  const zone=known||"Asia/Dhaka";
  try{new Intl.DateTimeFormat("en",{timeZone:zone}).format(now);}catch{return {zone:"unknown",text:"The requested IANA timezone is invalid. Ask the user for the correct city or timezone; do not substitute Bangladesh time."};}
  return {zone,text:"Fresh clock observation: "+new Intl.DateTimeFormat("en-GB",{timeZone:zone,dateStyle:"full",timeStyle:"long"}).format(now)+"; IANA timezone: "+zone+". Use this time and timezone, never infer local time from UTC."};
}
