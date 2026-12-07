#!/usr/bin/env node

/**
 * Google Maps Research CLI for Orvix
 * 
 * Usage:
 *   node scripts/maps_research.cjs "plant nursery in Austin" 5
 *   node scripts/maps_research.cjs "restaurants in Gulshan Dhaka" 8
 */

const fs = require('node:fs');
const path = require('node:path');
const { researchGoogleMaps, formatMarkdownReport } = require('../electron/agent/maps-researcher.cjs');

async function main() {
  const args = process.argv.slice(2);
  const query = args[0] || 'plant nursery in Austin Texas';
  const limit = parseInt(args[1], 10) || 5;

  console.log(`\n======================================================`);
  console.log(`🔍 ORVIX GOOGLE MAPS RESEARCHER`);
  console.log(`======================================================`);
  console.log(`Target Query : "${query}"`);
  console.log(`Max Listings : ${limit}`);
  console.log(`Engine       : Local Google Chrome (Playwright-Core)`);
  console.log(`Quotas / Cost: $0 (Unlimited & Free)`);
  console.log(`======================================================\n`);

  const startTime = Date.now();

  try {
    const data = await researchGoogleMaps(query, limit, {
      onProgress: (msg) => console.log(`[Maps] ${msg}`)
    });

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`\n✅ Completed in ${elapsed}s! Processed ${data.results.length} locations.\n`);

    // Output directory
    const outputDir = path.resolve(__dirname, '..', 'output');
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    const safeName = query.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40);
    const jsonPath = path.join(outputDir, `maps_${safeName}.json`);
    const mdPath = path.join(outputDir, `maps_${safeName}.md`);

    // Save JSON
    fs.writeFileSync(jsonPath, JSON.stringify(data, null, 2), 'utf-8');
    console.log(`📁 Raw Data JSON saved to : ${jsonPath}`);

    // Save Markdown Report
    const reportMd = formatMarkdownReport(data);
    fs.writeFileSync(mdPath, reportMd, 'utf-8');
    console.log(`📄 Formatted Report saved to: ${mdPath}`);

    // Print summary table to console
    console.log(`\n📋 QUICK PREVIEW OF RESULTS:\n`);
    for (const item of data.results) {
      if (item.error) {
        console.log(`❌ ${item.name}: Error loading`);
        continue;
      }
      console.log(`--------------------------------------------------`);
      console.log(`🏢 Name    : ${item.name}`);
      console.log(`⭐ Rating  : ${item.rating} (${item.reviews})`);
      console.log(`📞 Phone   : ${item.phone}`);
      console.log(`🌐 Website : ${item.website || 'NONE (No website listed)'} -> [${item.leadPriority}]`);
      console.log(`📍 Address : ${item.address}`);
      console.log(`📸 Photos  : ${item.photos.length} photo(s) collected`);
    }
    console.log(`--------------------------------------------------\n`);

  } catch (err) {
    console.error(`\n❌ Error during research:`, err.message);
    process.exit(1);
  }
}

main();
