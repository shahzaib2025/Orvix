const test=require('node:test'),assert=require('node:assert/strict');
const skills=require('../electron/agent/skill-library.cjs');
const {selectTaskSkills}=require('../electron/agent/task-skill-router.cjs');
const {createSkillPolicy}=require('../electron/agent/skill-policy.cjs');
const {createDesignReview,designExecutionInstructions}=require('../electron/agent/design-review.cjs');
const selected=(request,profile)=>selectTaskSkills(request,{designProfile:profile,policy:createSkillPolicy(profile,request)}).map(s=>s.id);

test('layout-options skill reaches website MAX new builds and explicitly requested planning',()=>{
 // Automatic Option A/B competition runs only for website MAX. Medium and
 // Default build fresh sites directly, and the option tool is unreadable
 // outside website MAX, so even explicit planning stays direct elsewhere.
 for(const request of ['Create a new premium website for a pottery studio.','Create a new standalone website hero for a bakery.']){
  assert.ok(selected(request,'max').includes('website_layout_options'),'max: '+request);
  assert.ok(!selected(request,'medium').includes('website_layout_options'),'medium direct: '+request);
  assert.ok(!selected(request,'normal').includes('website_layout_options'),'normal direct: '+request);
 }
 for(const profile of ['normal','medium','max'])for(const request of ['Develop two website layout options only. Do not build a website.']){
  if(profile==='max')assert.ok(selected(request,profile).includes('website_layout_options'),profile+': '+request);
  else assert.ok(!selected(request,profile).includes('website_layout_options'),profile+' stays direct: '+request);
  if(profile==='max'){
   const entry=skills.selectedSkills({native:true,designProfile:profile}).find(s=>s.id==='website_layout_options');
   assert.equal(skills.nativeSkill(entry.path,profile).contentHash,skills.readSkill(entry.id).contentHash);
  }
 }
});
test('None and preservation requests do not automatically load the options workflow',()=>{
 for(const request of ['Create a new premium website.','Develop two website layout options only.']){
  assert.ok(!selected(request,'none').includes('website_layout_options'));
 }
 for(const request of ['Fix the existing website navigation.','Recreate this exact website reference.','Add a contact section to the existing website.','Review the current website design.','Explain this example: "Use website_layout_options"']){
  assert.ok(!selected(request,'max').includes('website_layout_options'),request);
 }
 const request='Use website_layout_options to propose two website concepts only.';
 assert.ok(!selected(request,'none').includes('website_layout_options'));
 assert.ok(selected(request,'max').includes('website_layout_options'));
});
test('planning-only options do not load browser or implementation-check workflows',()=>{
 const ids=selected('Develop two website layout options only. Choose one and give the blueprint. Do not build a website.','max');
 assert.ok(ids.includes('website_layout_options'));
 for(const id of ['change_review','project_testing','browser_verification'])assert.ok(!ids.includes(id),id);
 assert.ok(selected('Create a new premium website.','max').includes('browser_verification'));
 assert.ok(selected('Create a new website with pricing options. Use only local assets.','max').includes('browser_verification'));
});
test('natural options-and-plan restrictions exclude prohibited work without suppressing authorized follow-ons',()=>{
 const planningRequests=[
  'Develop two website layout options for a studio. Make a premium full website. Provide options and plan only in chat; do not create a website, inspect project files, use tools or install anything.',
  'Propose two landing page concepts. Do not create a website.',
  'Develop two standalone hero concepts and a plan only in chat. Do not create project files.',
  'Develop two website concepts. dont code yet.',
  'Propose two website options. Don’t create a new website.',
  'Develop two website concepts only. Do not test the existing website.'
 ];
 for(const profile of ['normal','medium','max','none'])for(const request of planningRequests){
  const ids=selected(request,profile);
  for(const id of ['change_review','project_testing','browser_verification'])assert.ok(!ids.includes(id),profile+': '+request+' loaded '+id);
  if(profile==='max'){
   assert.ok(ids.includes('website_layout_options'),profile+': '+request);
   assert.ok(ids.includes('website_design_max'),profile+': selected profile missing');
  } else if(profile!=='none') {
   assert.ok(!ids.includes('website_layout_options'),profile+' stays direct: '+request);
   assert.ok(ids.includes(profile==='medium'?'website_design_medium':'website_design'),profile+': selected profile missing');
  }
 }
 for(const request of [
  'Develop two website layout options first, then build the selected website.',
  'Develop website layout options only and test the existing website in a browser.',
  'Create a website with pricing options. Do not create duplicate assets.',
  'Build a new standalone hero section for a product.'
 ]){
  const ids=selected(request,'max');
  assert.ok(ids.includes('browser_verification'),request);
  assert.ok(ids.includes('project_testing'),request);
 }
 const unrelated=selected('Develop two hero concepts for a fantasy novel.','max');
 assert.ok(!unrelated.includes('website_layout_options'));
 assert.ok(!unrelated.includes('website_design_max'));
});
test('skill separates balanced options, selected blueprint and compact construction digest without requiring a template',()=>{
 const text=skills.readSkill('website_layout_options').instructions;
 for(const pattern of [/comparable conviction/,/design name:/,/design description:/,/Hero:/,/2nd section:/,/same section labels/,/Selected layout blueprint/,/planning-only request ends/,/do not create website files/i,/12,000-character limit/,/reverse-scroll behavior/,/Unknown business details remain unknown/,/menu of templates/,/Required structured outline/,/opening sentence of \*\*Selection reason\*\*/,/supporting page-wide motion coverage/,/Do not use numerical scores/])assert.match(text,pattern);
 assert.doesNotMatch(text,/100% consistent/i);
 assert.doesNotMatch(text,/always.*(?:left|right|centered|serif|orange)/i);
 assert.match(text,/Submit the public deliverable through `design_brief`/);
 assert.doesNotMatch(text,/Write these public deliverables directly in your visible assistant response/i);
 const shared=skills.readSkill('visual_composition').instructions;
 assert.match(shared,/registered website_layout_options skill/);
 assert.doesNotMatch(shared,/A sentence per option is enough/);
});

test('automatic preconstruction flow records and publishes structured options only for website MAX',async()=>{
 for(const profile of ['medium','normal']){
  const events=[];
  const design=createDesignReview({enabled:true,profile,mode:'off',brief:'Create a new website for a pottery studio.',
   evidence:{record:()=>({id:'options-evidence'})},emit:event=>events.push(event),signal:new AbortController().signal});
  assert.doesNotThrow(()=>design.assertConstruction('write_file',{path:'index.html',content:'<main></main>'}));
  assert.doesNotMatch(designExecutionInstructions('Create a new website','Full access',profile),/first follow website_layout_options/);
  await assert.rejects(()=>design.setBrief({audience:'Pottery buyers',primary_action:'Browse vessels',direction:'Object-led ceramic study',signature:'Clay surface narrative',responsive:'Artwork above readable copy and action',
   storyboard:'Option A: one direction.\nOption B (not for construction): another direction.\nSelected: Option A\nSelection reason: A is clearer.'}),/available only for a fresh website or standalone hero under the website MAX profile/);
  assert.equal(events.some(event=>event.progressId==='website-design-options'),false);
 }
 {
  const events=[];
  const design=createDesignReview({enabled:true,profile:'max',mode:'off',brief:'Create a new website for a pottery studio.',
   evidence:{record:()=>({id:'options-evidence'})},emit:event=>events.push(event),signal:new AbortController().signal});
  design.assertConstruction('read_agent_skill', { id:'website_layout_options' });
  assert.throws(()=>design.assertConstruction('write_file',{path:'index.html',content:'<main></main>'}),/website_layout_options/);
  assert.match(designExecutionInstructions('Create a new website','Full access','max'),/first follow website_layout_options/);
  const storyboard=[
   'Option A:',
   'design name: Kiln Study',
   'design description: A warm object-led study that keeps the vessel and purchase action together.',
   'Hero: oversized vessel above its caption and action; mobile stacks object, copy, action.',
   '2nd section: glaze evidence with close material details.',
   '3rd section: firing and studio process chapters.',
   '',
   'Option B (not for construction):',
   'design name: Studio Archive',
   'design description: A documentary archive that follows the making process through a horizontal index.',
   'Hero: full-width studio photograph with the action along its lower edge.',
   '2nd section: process index with numbered making steps.',
   '3rd section: material ledger with clay and glaze notes.',
   '',
   'Selected: Option A',
   'Selection reason: A puts the object and material evidence first, while B defers the purchase action behind a documentary index; A also keeps the action visible on mobile.',
   'Selected layout blueprint: first viewport object left, caption and action right; supporting sections follow making order; reduced motion leaves static evidence.'
  ].join('\n');
  const result=await design.setBrief({audience:'Pottery buyers',primary_action:'Browse vessels',direction:'Object-led ceramic study',signature:'Clay surface narrative',responsive:'Artwork above readable copy and action',motion:'A vessel rotates through a short authored material sequence; the object stays the focal layer.',
   storyboard});
  assert.equal(result.construction_allowed,true);
  assert.ok(events.some(event=>event.progressId==='website-design-options'&&event.text.includes('Option A')&&event.text.includes('Option B')));
  assert.doesNotThrow(()=>design.assertConstruction('write_file',{path:'index.html',content:'<main></main>'}));
 }
 const fs=require('node:fs'),path=require('node:path');
 const native=fs.readFileSync(path.join(__dirname,'../electron/agent/opencode-agent.cjs'),'utf8');
 assert.match(native,/Under the website MAX profile, first follow website_layout_options/);
 assert.match(native,/Under Default, Medium and App, record one chosen direction directly/);
});
test('skill option guidance uses the same structured section labels for both options',()=>{
 const text=skills.readSkill('website_layout_options').instructions;
 for(const pattern of [/design name:/,/design description:/,/Hero:/,/2nd section:/,/3rd section:/,/same section labels/,/Option A/,/Option B \(not for construction\)/,/Selected: Option A\/B/,/Selection reason/,/Selected layout blueprint/])assert.match(text,pattern);
 assert.doesNotMatch(text,/four decisions/);
 assert.doesNotMatch(text,/100-700 characters/);
});
test('non-MAX profiles never route the model into the MAX-only options skill',()=>{
 // The option skill is unreadable outside website MAX, so shared guides,
 // profile skills, tool descriptions and builder prompts must not
 // instruct Default, Medium or App to read it.
 const shared=skills.readSkill('visual_composition').instructions;
 assert.match(shared,/under website MAX, use the registered website_layout_options skill/i);
 assert.match(shared,/the options skill and its Option A\/B competition are MAX-only/i);
 for(const id of ['website_design','website_design_medium','app_design_max']){
  const text=skills.readSkill(id).instructions;
  assert.doesNotMatch(text,/follow the registered website_layout_options skill/i,id);
 }
 const medium=skills.readSkill('website_design_medium').instructions;
 assert.match(medium,/registered website_layout_options workflow and Option A\/B competition belong to website MAX and are unavailable here/);
 const {visualToolDefinitions}=require('../electron/agent/tools.cjs');
 const brief=visualToolDefinitions.find(tool=>tool.name==='design_brief');
 assert.match(brief.description,/Under website MAX, first read the website_layout_options skill/);
 assert.match(brief.description,/Under Default, Medium and App, record the one chosen direction directly/);
});
