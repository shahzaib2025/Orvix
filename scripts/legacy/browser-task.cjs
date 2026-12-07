function isBrowserTask(request) {
  const value = String(request ?? '');
  if (!value.trim()) return false;
  const hasUrl = /\bhttps?:\/\/[^\s<>"']+/i.test(value);
  const hasBrowserTarget = /\b(?:browser|tabs\.open|fill_form|snapshot\.fields|web\s*page|webpage|web\s*site|website)\b/i.test(value);
  const hasBrowserAction = /\b(?:open|go\s+to|visit|navigate|browse|fill(?:\s+(?:in|out))?|type|enter|click|submit|select|check|test|verify|inspect|read|extract|report|tell|find|what|title|summary)\b/i.test(value);
  const hasFormTarget = /\b(?:form|field|input|login|sign\s+in|checkout)\b/i.test(value);
  const hasNamedBrowserTarget = /\b(?:website|web\s*site|webpage|web\s*page|page|site)\b/i.test(value);
  const requestsCreation = /\b(?:create|build|make|design|develop|write|implement|code)\b[\s\S]{0,100}\b(?:website|web\s*site|webpage|web\s*page|app|component|html|css|script)\b/i.test(value);
  if (requestsCreation) return false;
  if (/\b(?:orvix\s+browser|browser\s+tool|tabs\.open|fill_form|snapshot\.fields)\b/i.test(value)) return true;
  if (hasUrl) return hasBrowserAction || hasBrowserTarget || hasFormTarget;
  return hasNamedBrowserTarget && hasBrowserAction;
}

function browserRequirements(request) {
  const value = String(request ?? '');
  const instruction = value.replace(/\bhttps?:\/\/[^\s]+/gi, ' ');
  const forbidsFormAction = /\b(?:do\s+not|don'?t|without|never)\b[\s\S]{0,40}\b(?:fill|submit|reset|type|enter|select|check|login|sign\s+in)\b/i.test(instruction);
  const wantsForm = !forbidsFormAction && /\b(?:fill|type|enter|select|check(?:box)?|submit|login|sign\s+in)\b/i.test(instruction);
  const wantsReport = /\b(?:report|tell|extract|read|find|what|title|summary|values?|results?)\b/i.test(value);
  const requirements = [];
  if (wantsForm) {
    requirements.push({
      text: 'The requested browser page is open and its requested form fields contain the requested values.',
      verification_types: ['user_flow'],
    });
  } else {
    requirements.push({
      text: 'The requested browser page is open in the Orvix browser and shows the requested content.',
      verification_types: ['user_flow'],
    });
  }
  if (wantsReport) {
    requirements.push({
      text: 'The final reply reports the observed browser URL and the requested page facts or field values.',
      verification_types: ['user_flow'],
    });
  }
  return requirements;
}

module.exports = { isBrowserTask, browserRequirements };
