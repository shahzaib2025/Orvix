import type { ProgressContext } from './fastProgressVoice';
import { weatherLocation } from './fastWeather';

// Reviewed fallback wording describes only the pending operation. It never
// includes user secrets, entered values, or a claim that work has succeeded.
export function toolAcknowledgment(context: ProgressContext, language: 'bn' | 'en'): string {
  const name = context.operation?.name || '', action = context.operation?.action || '';
  if (name === 'get_weather' && !context.recovery) {
    const place = weatherLocation(context.operation?.subject || '');
    if (place) return place.acknowledgment[language === 'bn' ? 0 : 1];
  }
  let words: [string, string];
  if (context.recovery) {
    if (action === 'minimize') words = ['আচ্ছা, উইন্ডোটি আবার ছোট করার চেষ্টা করি।', 'Let me try minimizing the window again.'];
    else if (action === 'maximize') words = ['আচ্ছা, উইন্ডোটি আবার বড় করার চেষ্টা করি।', 'Let me try maximizing the window again.'];
    else if (action === 'restore') words = ['আচ্ছা, উইন্ডোটি আবার ফিরিয়ে আনি।', 'Let me try restoring the window again.'];
    else if (action === 'close') words = ['আচ্ছা, উইন্ডোটি আবার বন্ধ করি।', 'Let me try closing the window again.'];
    else if (action === 'focus') words = ['আচ্ছা, উইন্ডোটি আবার সামনে আনি।', 'Let me try bringing the window forward again.'];
    else words = ['আচ্ছা, আবার চেষ্টা করি।', 'Okay, trying that action again.'];
  }
  else if (name === 'open_local_file') words = ['আচ্ছা, ফাইলটা খুলছি।', 'Opening the file in its app.'];
  else if (name === 'open_in_explorer') words = ['আচ্ছা, ফোল্ডারটা খুলছি।', 'Let me open that folder.'];
  else if (name === 'position_window') words = ['আচ্ছা, উইন্ডোটা সাজাই।', 'Positioning the selected window.'];
  else if (name === 'manage_clipboard') {
    words = action === 'write'
      ? ['ক্লিপবোর্ডে কপি করে দিই।', 'Let me copy that to your clipboard.']
      : ['ক্লিপবোর্ডের লেখাটা দেখি।', 'Let me check your clipboard.'];
  }
  else if (name === 'system_control') {
    if (action === 'volume_get') words = ['আচ্ছা, ভলিউমটা দেখে নিই।', 'Let me check the volume.'];
    else if (/volume/.test(action)) words = ['আচ্ছা, ভলিউম ঠিক করি।', 'Let me adjust the volume.'];
    else if (action === 'brightness_get') words = ['আচ্ছা, ব্রাইটনেস দেখে নিই।', 'Let me check the brightness.'];
    else if (/brightness/.test(action)) words = ['আচ্ছা, ব্রাইটনেস ঠিক করি।', 'Let me adjust the brightness.'];
    else if (action === 'open_settings') words = ['আচ্ছা, সেটিংসটা খুলছি।', 'Let me open Settings.'];
    else if (action === 'system_vitals') words = ['সিস্টেমের অবস্থা দেখে নিই।', 'Let me check system status.'];
    else if (/media_/.test(action)) words = ['আচ্ছা, মিডিয়া কন্ট্রোল করি।', 'Let me control media playback.'];
    else words = ['আচ্ছা, সিস্টেম কাজটি দেখি।', 'Let me check that system action.'];
  }
  else if (name === 'delegate_background_task' || name === 'manage_background_task') {
    words = ['ব্যাকগ্রাউন্ড কাজটি দেখে নিই।', 'Let me handle the background task.'];
  }
  else if (name === 'web_search') words = ['আচ্ছা, তথ্যটা খুঁজে দেখি।', 'Okay, searching for the information.'];
  else if (name === 'read_web_page') words = ['হুম, পেজটা পড়ে দেখি।', 'Okay, reading the page.'];
  else if (/observe|snapshot|screen|capture|pc_status/.test(name)) words = ['আচ্ছা, বর্তমান অবস্থাটা দেখি।', 'Okay, checking the current state.'];
  else if (/search/.test(action)) words = ['আচ্ছা, খুঁজে দেখি।', 'Okay, searching for it.'];
  else if (/pause|stop/.test(action)) words = ['আচ্ছা, মিডিয়া থামাই।', 'Okay, pausing the media.'];
  else if (/play|resume/.test(action)) words = ['আচ্ছা, চালু করি।', 'Okay, starting the media.'];
  else if (/select/.test(action)) words = ['হুম, পছন্দটা বেছে নিই।', 'Okay, selecting the requested option.'];
  else if (name === 'browser_act' && /tab_close/.test(action)) words = ['আচ্ছা, ট্যাবটা বন্ধ করি।', 'Let me close that tab.'];
  else if (name === 'browser_act' && /tab_open|navigate/.test(action)) words = ['আচ্ছা, পেজটা খুলছি।', 'Let me open that page.'];
  else if (name === 'desktop_act' && /launch/.test(action)) words = ['আচ্ছা, অ্যাপটা খুলছি।', 'Let me open that app.'];
  else if (/open|launch/.test(action) || /open|launch/.test(name)) words = ['আচ্ছা, খুলে দেখি।', 'Okay, opening it.'];
  else if (/minimize/.test(action)) words = ['আচ্ছা, উইন্ডোটা ছোট করি।', 'Okay, minimizing the window.'];
  else if (/maximize/.test(action)) words = ['আচ্ছা, উইন্ডোটা বড় করি।', 'Let me maximize that.'];
  else if (/restore/.test(action)) words = ['আচ্ছা, উইন্ডোটা ফিরিয়ে আনি।', 'Let me restore that.'];
  else if (/focus/.test(action)) words = ['আচ্ছা, উইন্ডোটা সামনে আনি।', 'Okay, bringing the window forward.'];
  else if (/close/.test(action)) words = ['আচ্ছা, বন্ধ করি।', 'Okay, closing it.'];
  else if (/list|directory/.test(name)) words = ['আচ্ছা, ফাইলের তালিকাটা দেখি।', 'Okay, checking the file list.'];
  else if (/read/.test(name)) words = ['হুম, ফাইলটা পড়ে দেখি।', 'Okay, reading the file.'];
  else if (name === 'write_file') words = ['ফাইলটা তৈরি করি।', 'Let me prepare that file.'];
  else if (action === 'type') words = ['লেখাটি টাইপ করে দিই।', 'Let me type that text.'];
  else if (/write|draft/.test(name + ' ' + action)) words = ['আচ্ছা, লিখে দিই।', 'Okay, preparing the text.'];
  else if (/click/.test(action)) words = ['আচ্ছা, বেছে নেওয়া জায়গায় চাপি।', 'Let me click that.'];
  else if (/scroll/.test(action)) words = ['আচ্ছা, পেজটা সরিয়ে দেখি।', 'Okay, scrolling the page.'];
  else if (name === 'get_weather') words = ['আচ্ছা, আবহাওয়াটা দেখে নিই।', 'Okay, checking the weather.'];
  else words = ['আচ্ছা, পরের কাজটা করি।', 'Okay, starting the next operation.'];
  return words[language === 'bn' ? 0 : 1];
}

// Guard against contradictory spoken text (for instance, a stale clip that
// claims minimizing on a focus/maximize retry, or browser on a local app).
export function acknowledgmentMatchesContext(text: string, context: ProgressContext): boolean {
  const spoken = String(text || '').trim();
  if (!spoken) return false;
  const name = context.operation?.name || '';
  const action = String(context.operation?.action || '');
  if (context.recovery) {
    if (action !== 'minimize' && /\bminimiz|ছোট করা/i.test(spoken)) return false;
    if (action !== 'maximize' && /\bmaximiz|বড় করা|বড় করা/i.test(spoken)) return false;
    if (action !== 'restore' && /\brestor|আগের অবস্থা|ফিরিয়ে/i.test(spoken)) return false;
    if (action !== 'close' && /\bclos|বন্ধ/i.test(spoken)) return false;
    if (action !== 'focus' && /\bfocus|forward|সামনে আন/i.test(spoken)) return false;
  }
  if (['open_local_file', 'open_in_explorer', 'desktop_act'].includes(name) && /\bbrowser\b|ব্রাউজার/i.test(spoken)) return false;
  if ((action === 'type' || name === 'manage_clipboard') && /\bwrit\w*\s+the\s+file\b|ফাইল/i.test(spoken)) return false;
  if (name === 'browser_act' && action === 'tab_close' && /\bwindow\b|উইন্ডো/i.test(spoken)) return false;
  if (name === 'get_weather' && context.operation?.subject) {
    const expectedPlace = weatherLocation(context.operation.subject);
    const spokenPlace = weatherLocation(spoken);
    if (expectedPlace && spokenPlace && expectedPlace.key !== spokenPlace.key) return false;
  }
  return true;
}

// Fast, reviewed alternatives for the same pending operation. The prepared
// speech path uses these to avoid replaying one clip for every occurrence.
// They contain generic action wording only; no user data belongs here.
export function toolAcknowledgmentVariants(context: ProgressContext, language: 'bn' | 'en'): string[] {
  const primary = toolAcknowledgment(context, language);
  if (context.recovery) return [primary];
  const name = context.operation?.name || '';
  const action = String(context.operation?.action || '');
  const en = language === 'en';
  const subject = `${context.operation?.subject || ''} ${context.goal || ''}`;
  const desktop = /desktop|ডেস্কটপ/i.test(subject);
  let alternatives: string[] = [];
  if (name === 'list_directory') {
    alternatives = en
      ? desktop ? ['Let me check your Desktop files.', 'Let me check the files.'] : ['Let me check the files.', 'Let me look at that folder.']
      : desktop ? ['আচ্ছা, আপনার ডেস্কটপের ফাইলগুলো দেখি।', 'আচ্ছা, ফাইলগুলো দেখে নিই।'] : ['আচ্ছা, ফাইলগুলো দেখে নিই।', 'এবার ফোল্ডারটা দেখি।'];
  } else if (name === 'read_file') {
    alternatives = en ? ['Let me read that file.'] : ['ফাইলটা পড়ে দেখি।'];
  } else if (name === 'search_files') {
    alternatives = en ? ['Let me find that file.', 'Okay, searching for it.'] : ['ফাইলটা খুঁজে দেখি।', 'আচ্ছা, খুঁজে দেখি।'];
  } else if (name === 'search_content') {
    alternatives = en ? ['Let me search inside that file.'] : ['ফাইলের ভেতরটা দেখি।'];
  } else if (name === 'web_search') {
    alternatives = en ? ['Let me look that up.', 'Okay, searching for it.'] : ['আচ্ছা, তথ্যটা খুঁজে দেখি।', 'আচ্ছা, খুঁজে দেখি।'];
  } else if (name === 'read_web_page') {
    alternatives = en ? ['Let me read that page.'] : ['হুম, পেজটা পড়ে দেখি।'];
  } else if (name === 'manage_clipboard') {
    alternatives = en
      ? (action === 'write' ? ['Let me copy that to your clipboard.'] : ['Let me check your clipboard.'])
      : (action === 'write' ? ['ক্লিপবোর্ডে কপি করে দিই।'] : ['ক্লিপবোর্ডের লেখাটা দেখি।', 'আচ্ছা, বর্তমান অবস্থাটা দেখি।']);
  } else if (name === 'write_file') {
    alternatives = en ? ['Let me prepare that file.'] : ['ফাইলটা তৈরি করি।'];
  } else if (name === 'open_local_file') {
    alternatives = en ? ['Opening the file in its app.', 'Okay, opening it.'] : ['আচ্ছা, ফাইলটা খুলছি।'];
  } else if (name === 'get_weather') {
    // Keep the city-specific primary first; the generic line is only a
    // follow-up alternative.
    alternatives = en ? ['Let me check the weather.'] : ['আচ্ছা, আবহাওয়াটা দেখে নিই।'];
    return [...new Set([primary, ...alternatives])];
  } else if (!name || name === 'unknown') {
    alternatives = en ? ["I'll check that.", 'Let me take a look.'] : ['আচ্ছা, পরের কাজটা করি।', 'আচ্ছা, বর্তমান অবস্থাটা দেখি।'];
  }
  return [...new Set([...alternatives, primary])];
}
