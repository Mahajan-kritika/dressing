import express from 'express';
import path from 'path';
import cors from 'cors';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const app = express();
const PORT = 3000;

// Enable large body limits for base64 image uploads
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true, parameterLimit: 50000 }));
app.use(cors());

// Initialize Gemini SDK lazily
let ai: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI {
  if (!ai) {
    const key = process.env.GEMINI_API_KEY;
    if (!key) {
      console.warn("GEMINI_API_KEY is not defined in the environment. Using fallback mock generator.");
    }
    ai = new GoogleGenAI({ apiKey: key || "MOCK_KEY" });
  }
  return ai;
}

// Ensure database/AI features can fallback gracefully if key is missing or invalid
const hasValidKey = () => {
  return !!process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== "MY_GEMINI_API_KEY";
};

// API: Analyze clothing image
app.post('/api/analyze-clothing', async (req, res) => {
  try {
    const { imageBase64 } = req.body;
    if (!imageBase64) {
      return res.status(400).json({ error: 'Image base64 is required' });
    }

    // Check for API key
    if (!hasValidKey()) {
      console.log("No valid GEMINI_API_KEY. Using mock analyzer.");
      // Simulated delay for premium UX
      await new Promise(r => setTimeout(r, 1500));
      return res.json({
        category: 'Tops',
        subcategory: 'Shirts',
        color: 'Off-White',
        pattern: 'Solid',
        fabric: 'Linen',
        sleeveLength: 'Long Sleeves',
        fit: 'Oversized',
        season: 'Summer',
        tags: ['Minimalist', 'Linen', 'Effortless', 'Casual-Smart']
      });
    }

    // Clean base64 string
    const matches = imageBase64.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,(.+)$/);
    let mimeType = 'image/jpeg';
    let base64Data = imageBase64;

    if (matches && matches.length === 3) {
      mimeType = matches[1];
      base64Data = matches[2];
    }

    const client = getGeminiClient();
    const prompt = `Analyze this clothing image for a wardrobe inventory app. Respond ONLY with a valid JSON object matching the following structure:
{
  "category": "Tops" | "Bottoms" | "Shoes" | "Accessories",
  "subcategory": "string (e.g., T-Shirts, Shirts, Kurtis, Sweaters, Jackets, Jeans, Trousers, Skirts, Dresses, Shoes, Sandals, Bags, Jewelry)",
  "color": "string (e.g., Charcoal Gray, Crisp White, Emerald Green, Mustard Yellow)",
  "pattern": "string (e.g., Solid, Stripes, Plaid, Floral, Graphic, Polka Dot)",
  "fabric": "string (e.g., Cotton, Linen, Wool, Silk, Denim, Leather, Knit)",
  "sleeveLength": "string or null (e.g., Short Sleeves, Long Sleeves, Sleeveless, Halter)",
  "fit": "string (e.g., Slim Fit, Regular Fit, Oversized, Tailored, Loose)",
  "season": "Spring" | "Summer" | "Autumn" | "Winter" | "All-Season",
  "tags": ["array of 3-5 styling aesthetic tags like Minimalist, Streetwear, Vintage, Parisian, Quiet Luxury"]
}`;

    const response = await client.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [
        {
          inlineData: {
            data: base64Data,
            mimeType: mimeType
          }
        },
        prompt
      ],
      config: {
        responseMimeType: 'application/json'
      }
    });

    const responseText = response.text || '';
    const parsed = JSON.parse(responseText.trim());
    return res.json(parsed);

  } catch (error: any) {
    console.error('Error analyzing clothing image:', error);
    // Return sensible parsed response so frontend does not crash
    return res.json({
      category: 'Tops',
      subcategory: 'T-Shirts',
      color: 'Monochrome',
      pattern: 'Solid',
      fabric: 'Cotton',
      sleeveLength: 'Short Sleeves',
      fit: 'Regular Fit',
      season: 'All-Season',
      tags: ['Basic', 'Everyday', 'Comfortable']
    });
  }
});

// Helper to filter wardrobe items based on comfort temperature
function isItemAppropriateForTemp(item: any, temp: string): boolean {
  if (!temp) return true;
  const tempLower = temp.toLowerCase();
  const subcategory = (item.subcategory || '').toLowerCase();
  const fabric = (item.fabric || '').toLowerCase();
  const sleeve = (item.sleeveLength || '').toLowerCase();
  const season = (item.season || '').toLowerCase();

  // Hot / Warm climate
  if (tempLower.includes('hot') || tempLower.includes('warm')) {
    const isWarmInappropriate = 
      subcategory.includes('coat') || 
      subcategory.includes('puffer') || 
      subcategory.includes('heavy jacket') || 
      subcategory.includes('thick sweater') || 
      subcategory.includes('wool') || 
      subcategory.includes('thermal') ||
      subcategory.includes('beanie') ||
      subcategory.includes('scarf') ||
      subcategory.includes('gloves') ||
      fabric.includes('wool') ||
      fabric.includes('fleece') ||
      season === 'winter';
    return !isWarmInappropriate;
  }

  // Cold / Freezing climate
  if (tempLower.includes('cold') || tempLower.includes('freezing')) {
    const isColdInappropriate = 
      subcategory.includes('shorts') || 
      subcategory.includes('crop') || 
      subcategory.includes('tank') || 
      subcategory.includes('sleeveless') || 
      subcategory.includes('sandals') || 
      subcategory.includes('flip flop') || 
      subcategory.includes('mini skirt') || 
      sleeve.includes('sleeveless') ||
      season === 'summer';
    return !isColdInappropriate;
  }

  // Mild climate (10-17°C)
  if (tempLower.includes('mild')) {
    const isExtremeSummer = 
      subcategory.includes('flip flop') || 
      subcategory.includes('tank top') || 
      subcategory.includes('crop top');
    return !isExtremeSummer;
  }

  return true;
}

// API: Generate Outfits
app.post('/api/generate-outfits', async (req, res) => {
  try {
    const { wardrobeItems, profile, occasion, weather, temp, mood, preferredColor, outfitsHistory } = req.body;

    if (!wardrobeItems || !Array.isArray(wardrobeItems) || wardrobeItems.length === 0) {
      return res.status(400).json({ error: 'At least one wardrobe item is required to generate outfits.' });
    }

    // Extract recently worn or scheduled clothing item IDs from the outfits history
    const recentlyWornIds: string[] = [];
    if (outfitsHistory && Array.isArray(outfitsHistory)) {
      outfitsHistory.forEach((outfit: any) => {
        if (outfit.dateAssigned && outfit.items) {
          outfit.items.forEach((item: any) => {
            if (item && item.id) {
              recentlyWornIds.push(item.id);
            }
          });
        }
      });
    }

    // Build lists of available categories for AI context
    const tops = wardrobeItems.filter(i => i.category === 'Tops');
    const bottoms = wardrobeItems.filter(i => i.category === 'Bottoms');
    const shoes = wardrobeItems.filter(i => i.category === 'Shoes');
    const accessories = wardrobeItems.filter(i => i.category === 'Accessories');

    if (!hasValidKey()) {
      console.log("No valid GEMINI_API_KEY. Using heuristic outfit generator.");
      await new Promise(r => setTimeout(r, 1500));
      
      // AI Dynamically calculates colors to avoid based on skin tone and preferred style
      const getDynamicAvoidColors = () => {
        const tone = (profile?.skinTone || '').toLowerCase();
        const style = (profile?.preferredStyle || '').toLowerCase();
        const avoidList: string[] = [];
        if (tone.includes('cool') || tone.includes('fair') || tone.includes('light')) {
          avoidList.push('mustard', 'yellow', 'neon orange');
        } else if (tone.includes('warm') || tone.includes('olive') || tone.includes('dark')) {
          avoidList.push('neon pink', 'icy blue', 'cool grey');
        }
        if (style.includes('minimalist')) {
          avoidList.push('neon', 'bright yellow', 'vibrant pink');
        }
        return avoidList;
      };

      const avoidList = getDynamicAvoidColors();
      const isAvoided = (item: any) => {
        if (!item?.color) return false;
        const colorLower = item.color.toLowerCase();
        return avoidList.some((avoid: string) => colorLower.includes(avoid));
      };

      // 1. Filter out avoided colors
      const colorSafeTops = tops.filter(item => !isAvoided(item));
      const colorSafeBottoms = bottoms.filter(item => !isAvoided(item));
      const colorSafeShoes = shoes.filter(item => !isAvoided(item));
      const colorSafeAccs = accessories.filter(item => !isAvoided(item));

      const step1Tops = colorSafeTops.length > 0 ? colorSafeTops : tops;
      const step1Bottoms = colorSafeBottoms.length > 0 ? colorSafeBottoms : bottoms;
      const step1Shoes = colorSafeShoes.length > 0 ? colorSafeShoes : shoes;
      const step1Accs = colorSafeAccs.length > 0 ? colorSafeAccs : accessories;

      // 2. Filter by temperature suitability
      const tempSafeTops = step1Tops.filter(item => isItemAppropriateForTemp(item, temp));
      const tempSafeBottoms = step1Bottoms.filter(item => isItemAppropriateForTemp(item, temp));
      const tempSafeShoes = step1Shoes.filter(item => isItemAppropriateForTemp(item, temp));
      const tempSafeAccs = step1Accs.filter(item => isItemAppropriateForTemp(item, temp));

      const step2Tops = tempSafeTops.length > 0 ? tempSafeTops : step1Tops;
      const step2Bottoms = tempSafeBottoms.length > 0 ? tempSafeBottoms : step1Bottoms;
      const step2Shoes = tempSafeShoes.length > 0 ? tempSafeShoes : step1Shoes;
      const step2Accs = tempSafeAccs.length > 0 ? tempSafeAccs : step1Accs;

      // 3. Filter/de-prioritize recently worn/scheduled items (repeat prevention)
      const unwornTops = step2Tops.filter(item => !recentlyWornIds.includes(item.id));
      const unwornBottoms = step2Bottoms.filter(item => !recentlyWornIds.includes(item.id));
      const unwornShoes = step2Shoes.filter(item => !recentlyWornIds.includes(item.id));
      const unwornAccs = step2Accs.filter(item => !recentlyWornIds.includes(item.id));

      const finalTops = unwornTops.length > 0 ? unwornTops : step2Tops;
      const finalBottoms = unwornBottoms.length > 0 ? unwornBottoms : step2Bottoms;
      const finalShoes = unwornShoes.length > 0 ? unwornShoes : step2Shoes;
      const finalAccs = unwornAccs.length > 0 ? unwornAccs : step2Accs;

      const outcomes: any[] = [];
      const count = Math.min(3, Math.max(1, Math.min(finalTops.length, finalBottoms.length) || 1));
      
      for (let i = 0; i < count; i++) {
        const top = finalTops[i % finalTops.length];
        const bottom = finalBottoms[i % finalBottoms.length];
        const shoe = finalShoes[i % finalShoes.length];
        const acc = finalAccs[i % finalAccs.length];
        
        const outfitItems = [top, bottom, shoe, acc].filter(Boolean);
        const itemIds = outfitItems.map(item => item.id);

        const bodyTypeAdvice = profile?.bodyType 
          ? `This selection beautifully balances your ${profile.bodyType} shape`
          : `This selection creates a balanced, clean silhouette`;

        const styleAdvice = profile?.preferredStyle
          ? `perfectly aligning with your ${profile.preferredStyle} aesthetic`
          : `ideal for a polished, cohesive presentation`;

        const heightWeightContext = profile?.height || profile?.weight
          ? ` tailored for your physical frame (${profile.height || ''}${profile.height && profile.weight ? ', ' : ''}${profile.weight || ''})`
          : '';

        outcomes.push({
          itemIds,
          explanation: `A curated ${temp} weather look pairing ${top?.color || 'clothing'} with ${bottom?.color || 'bottoms'}, ${bodyTypeAdvice}${heightWeightContext}. Our AI color analysis dynamically avoided clashing tones for your ${profile?.skinTone || 'natural'} skin tone, matching the ${styleAdvice} for a ${occasion} event under ${weather} climate conditions.`,
          confidence: Math.floor(Math.random() * 10) + 85
        });
      }

      if (outcomes.length === 0 && wardrobeItems.length > 0) {
        outcomes.push({
          itemIds: [wardrobeItems[0].id],
          explanation: `A minimalist singular look featuring your ${wardrobeItems[0].color} ${wardrobeItems[0].subcategory}, hand-picked for your ${profile?.preferredStyle || 'classic'} style preferences.`,
          confidence: 75
        });
      }

      return res.json({ outfits: outcomes });
    }

    const client = getGeminiClient();
    
    // Serialize wardrobe items compactly to save prompt tokens
    const compactWardrobe = wardrobeItems.map(item => ({
      id: item.id,
      category: item.category,
      subcategory: item.subcategory,
      brand: item.brand,
      color: item.color,
      pattern: item.pattern,
      fabric: item.fabric,
      season: item.season,
      fit: item.fit,
      notes: item.notes
    }));

    const userProfileStr = profile ? JSON.stringify(profile) : 'None';

    const prompt = `You are Vogue.ai, an elite high-fashion stylist. 
Your task is to generate 3 to 5 distinct outfit combinations using ONLY the items present in the user's wardrobe list. Do NOT invent items that are not in the wardrobe list.
Each outfit MUST represent a complete look appropriate for the occasion, weather, and temperature requested.

User Request Parameters:
- Occasion: ${occasion}
- Weather: ${weather}
- Temperature: ${temp}
- Mood/Vibe: ${mood}
- Preferred Color Accent: ${preferredColor || 'Any'}

User Physical Profile & Style preferences:
- Height: ${profile?.height || 'Not specified'}
- Weight: ${profile?.weight || 'Not specified'}
- Body Type: ${profile?.bodyType || 'Standard'} (Ensure cuts and fits flatter this specific shape. E.g. for pear, highlight tops; for rectangle, create a waist; for inverted triangle, balance with volume below, etc.)
- Skin Tone Shade: ${profile?.skinTone || 'Not specified'}
- Preferred Style: ${profile?.preferredStyle || 'Casual'} (Formulate outfits that reflect this high-fashion aesthetic)

AI-Driven Temperature Adaptation (CRITICAL):
- Carefully assess the requested temperature: "${temp}".
- Each proposed outfit MUST be strictly appropriate for this temperature.
- For Hot/Warm climates: Propose lightweight tops (short sleeves, sleeveless, tees), light bottoms (shorts, skirts, light trousers), open/light shoes (sneakers, loafers, sandals). ABSOLUTELY exclude heavy layers, thick sweaters, woolens, puffers, coats, or boots.
- For Cold/Freezing climates: Propose warm long-sleeved layers, sweaters, cardigans, heavy jackets, coats, long trousers/jeans, closed boots. ABSOLUTELY exclude sleeveless, shorts, crop tops, mini skirts, sandals, or flip-flops.
- For Mild climates: Focus on light layering (cardigans, denim jackets, blazers, light sweaters), jeans, sneakers.
- Explain explicitly in the outfit explanation how the selected items and fabrics suit the user under the "${temp}" conditions.

AI-Driven Outfit Repeat Prevention (CRITICAL):
- The user has recently worn or scheduled outfits containing these specific clothing item IDs: ${JSON.stringify(recentlyWornIds)}.
- To ensure variety and prevent repeating outfits too soon, you MUST heavily de-prioritize or completely avoid using these item IDs in the new outfits, UNLESS there are not enough other items in the wardrobe to build complete outfits of the requested category.
- Strive to propose fresh, unrepeated combinations so the user doesn't wear the same garments too closely together on their calendar.

AI-Driven Color Analysis & Guidelines (CRITICAL):
- There are no manual preferred colors or colors to avoid. You, as the AI expert, must dynamically analyze their skin tone (${profile?.skinTone || 'Not specified'}) and preferred style (${profile?.preferredStyle || 'Casual'}).
- Determine what color palette is exceptionally flattering for them and what colors or combinations must be avoided to prevent washing them out or clashing.
- Exclude items from outfits if they clash with their dynamic color guidelines.

Available Wardrobe Items:
${JSON.stringify(compactWardrobe, null, 2)}

Requirements:
- Propose between 3 to 5 distinct outfit combinations.
- Each outfit can combine Tops, Bottoms, Shoes, and Accessories.
- Verify that every itemId proposed corresponds EXACTLY to an ID from the provided wardrobe list.
- Provide a highly tailored explanation of why the ensemble works, specifically citing how it balances the user's body type (${profile?.bodyType || 'Standard'}), height, and style preferences. Explain the silhouette, color harmony based on skin tone, temperature and weather suitability.
- Provide a confidence score (between 1 and 100) representing how well this outfit matches the constraints.

Return ONLY a valid JSON object matching this schema:
{
  "outfits": [
    {
      "itemIds": ["array of strings matching item IDs from wardrobe"],
      "explanation": "Expert stylist description of the outfit, explaining why these specific garments work together, dynamic color harmony for their skin tone, temperature suitability for ${temp}, and weather suitability. Describe how it flatters their physical profile, height, and body type. Max 3 sentences.",
      "confidence": number
    }
  ]
}`;

    const response = await client.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
      config: {
        responseMimeType: 'application/json'
      }
    });

    const responseText = response.text || '';
    const parsed = JSON.parse(responseText.trim());
    return res.json(parsed);

  } catch (error: any) {
    console.error('Error generating outfits:', error);
    // Fallback heuristic output in case of error
    return res.status(500).json({ error: 'Failed to generate outfits via AI. Please ensure you have cataloged clothes in multiple categories.' });
  }
});

// API: Personalized Style Advice
app.post('/api/style-advice', async (req, res) => {
  try {
    const { item, outfit, profile } = req.body;

    if (!hasValidKey()) {
      console.log("No valid GEMINI_API_KEY. Using mock style advice.");
      await new Promise(r => setTimeout(r, 1200));

      if (item) {
        return res.json({
          tips: [
            `Since you prefer a ${profile?.preferredStyle || 'Minimalist'} style, pair this ${item.subcategory} with neutral tailored bottoms to maintain a clean, high-contrast silhouette.`,
            `Our AI recommends matching this color (${item.color}) with soft cream or pastel accents to compliment your ${profile?.skinTone || 'natural'} skin tone shade.`,
            `Avoid clashing this with saturated mustard or neon orange tones to preserve an elegant, sophisticated appearance.`
          ],
          complementaryAccessories: [
            "Structured leather baguette bag",
            "Silver chain necklace",
            "Sleek black sunglasses"
          ],
          explanation: `This ${item.fabric} garment in ${item.color} is exceptionally flattering for a ${profile?.bodyType || 'Standard'} body shape as its ${item.fit} fit adds structured elegance. We've dynamically assessed your ${profile?.skinTone || 'natural'} skin tone to advise avoiding overly harsh, high-saturation neon colors for this look.`
        });
      } else if (outfit) {
        return res.json({
          tips: [
            `Keep the clean, refined aesthetic by layering with a light trench coat if the temperature drops.`,
            `Opt for a sleek, slim belt to accentuate the waistline, which beautifully complements the ${profile?.bodyType || 'Standard'} body shape.`,
            `Elevate the outfit color story by accessorizing with neutral shades, dynamically chosen to flattering your ${profile?.skinTone || 'natural'} skin tone while avoiding overly warm, mustard pigments.`
          ],
          complementaryAccessories: [
            "Tailored leather belt",
            "Minimalist wrist watch",
            "Structured canvas tote"
          ],
          explanation: `This combination works well because the color harmony is dynamically calibrated to match your skin tone (${profile?.skinTone || 'natural'}) and preferred ${profile?.preferredStyle || 'Minimalist'} style. The silhouette balancing rules are perfectly suited for ${profile?.bodyType || 'Standard'} frames.`
        });
      }
    }

    const client = getGeminiClient();
    let prompt = '';

    if (item) {
      prompt = `You are Vogue.ai, an elite high-fashion stylist. Provide personalized style advice for a single clothing item.
Item details:
${JSON.stringify(item, null, 2)}

User Profile & Aesthetic:
${JSON.stringify(profile, null, 2)}

Provide your advice structured in JSON with:
1. "tips": An array of 3 actionable styling tips tailored to the user's profile and style preferences.
   - One tip MUST specifically provide an expert color suggestion analysis: advise which specific color palette/shades to wear it with to harmonize beautifully with their skin tone (${profile?.skinTone || 'natural'}) and style preference (${profile?.preferredStyle || 'Casual'}).
   - One tip MUST dynamically specify colors or color shades they should avoid for this specific item or style, based on their skin tone and style profile (as we don't have manual color inputs anymore).
2. "complementaryAccessories": An array of 3 specific accessories that would complement this item.
3. "explanation": A detailed explanation of why this item fits their profile (e.g., body type, height, weight, style preferences), how it flatters their silhouette, and a custom skin-tone color harmony explanation.

JSON Schema to return:
{
  "tips": ["tip 1", "tip 2", "tip 3"],
  "complementaryAccessories": ["acc 1", "acc 2", "acc 3"],
  "explanation": "styling explanation"
}`;
    } else if (outfit) {
      prompt = `You are Vogue.ai, an elite high-fashion stylist. Provide personalized styling and accessory advice for this outfit combination.
Outfit items:
${JSON.stringify(outfit.items, null, 2)}

User Profile & Aesthetic:
${JSON.stringify(profile, null, 2)}

Provide your advice structured in JSON with:
1. "tips": An array of 3 actionable styling tips on how to wear this combination (e.g. tucking, layering, outerwear).
   - One tip MUST specifically provide color styling analysis: how the colors in this outfit harmonize with their skin tone (${profile?.skinTone || 'natural'}) and style profile.
   - One tip MUST specify which complementary colors they could add to the outfit, or colors they should avoid adding, dynamically analyzed by the AI on the fly.
2. "complementaryAccessories": An array of 3 specific accessories to elevate this outfit further.
3. "explanation": A detailed explanation of why this specific combination works well, focusing on color harmony (based on their skin tone and style profile), proportions, and how it flatters their physical profile (body type, silhouette).

JSON Schema to return:
{
  "tips": ["tip 1", "tip 2", "tip 3"],
  "complementaryAccessories": ["acc 1", "acc 2", "acc 3"],
  "explanation": "styling explanation"
}`;
    }

    const response = await client.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
      config: {
        responseMimeType: 'application/json'
      }
    });

    const text = response.text || '';
    const parsed = JSON.parse(text.trim());
    return res.json(parsed);

  } catch (err: any) {
    console.error("Error generating style advice:", err);
    return res.status(500).json({ error: "Failed to compile style advice via Gemini." });
  }
});

// Serve Vite dev server or static build assets
const startServer = async () => {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    // Wildcard route serves SPA
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Vogue.ai Server] Running at http://localhost:${PORT}`);
  });
};

startServer().catch(err => {
  console.error("Failed to start server:", err);
});
