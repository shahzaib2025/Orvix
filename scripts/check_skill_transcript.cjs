const fs = require('fs');
const content = fs.readFileSync('scripts/step_1975.txt', 'utf8');

console.log('designProfile occurrences:');
const dp = [...content.matchAll(/designProfile[^\n\r,}]+/gi)];
console.log(dp.map(m => m[0]));

console.log('\nset_design_brief occurrences:');
const sdb = [...content.matchAll(/"name":\s*"set_design_brief"[^}]+/gi)];
console.log('set_design_brief count:', sdb.length);

console.log('\nSkills mentioned:');
const skills = [...content.matchAll(/(?:website_design_max|website_design|visual_composition|gsap|lenis|scrolltrigger)/gi)];
const uniqueSkills = [...new Set(skills.map(m => m[0].toLowerCase()))];
console.log('Unique design skills found in step 1975:', uniqueSkills);
