import type { TemplateInput } from "./service.js";

// The 20 templates (docs/whatsapp/templates.md): 4 templates in en, hi, kn, ta and te. Approved by
// the owner on 29 Nov 2026 and rewritten on 11 Dec 2026 in everyday wording, for Utility. Edit the
// doc and copy the text here rather than editing here alone.

const name = { name: "customer_name", example: "Priya" };
const service = { name: "service", example: "a mobile app" };
const callTime = { name: "call_time", example: "Tue 1 Dec, 4:30 PM IST" };
const staff = { name: "staff_name", example: "Arun" };

const footer = {
  en: "Reply STOP to stop messages",
  hi: "मैसेज नहीं चाहिए तो STOP लिखकर भेजें",
  kn: "ಮೆಸೇಜ್ ಬೇಡವೆಂದರೆ STOP ಎಂದು ರಿಪ್ಲೈ ಮಾಡಿ",
  ta: "மெசேஜ் வேண்டாம் என்றால் STOP என ரிப்ளை செய்யுங்கள்",
  te: "మెసేజ్‌లు వద్దంటే STOP అని రిప్లై చేయండి",
} as const;

type Lang = keyof typeof footer;

function template(
  templateName: string,
  language: Lang,
  body: string,
  variables: TemplateInput["variables"],
): TemplateInput {
  return {
    name: templateName,
    language,
    category: "UTILITY",
    purpose: templateName.startsWith("enquiry_") ? "enquiry" : "service",
    body,
    footer: footer[language],
    variables,
  };
}

export const approvedTemplates: TemplateInput[] = [
  // 1. First reply to a website enquiry where the customer chose WhatsApp.
  template(
    "enquiry_whatsapp_reply",
    "en",
    "Hi {{customer_name}}, thank you for your enquiry about {{service}} on our website.\n\nYou asked us to reply on WhatsApp, so we'll continue here. I'm the Aeterna Tech Labs automated assistant, and our team is here too.\n\nAsk me anything about your project.",
    [name, service],
  ),
  template(
    "enquiry_whatsapp_reply",
    "hi",
    "नमस्ते {{customer_name}}, हमारी वेबसाइट पर आपकी पूछताछ के लिए धन्यवाद।\n\nआपने WhatsApp पर जवाब मांगा था, इसलिए हम यहीं बात करेंगे। मैं Aeterna Tech Labs का ऑटोमेटेड असिस्टेंट हूं, और हमारी टीम भी यहां है।\n\nअपने प्रोजेक्ट के बारे में जो भी पूछना हो, यहां पूछें।",
    [name],
  ),
  template(
    "enquiry_whatsapp_reply",
    "kn",
    "ನಮಸ್ಕಾರ {{customer_name}}, ನಮ್ಮ ವೆಬ್‌ಸೈಟ್‌ನಲ್ಲಿ ನೀವು ಕಳುಹಿಸಿದ ಎನ್‌ಕ್ವೈರಿಗೆ ಧನ್ಯವಾದಗಳು.\n\nನೀವು WhatsApp ನಲ್ಲಿ ಉತ್ತರ ಕೇಳಿದ್ದರಿಂದ, ಇಲ್ಲೇ ಮಾತನಾಡೋಣ. ನಾನು Aeterna Tech Labs ನ ಆಟೋಮೇಟೆಡ್ ಅಸಿಸ್ಟೆಂಟ್, ನಮ್ಮ ಟೀಮ್ ಕೂಡ ಇಲ್ಲೇ ಇದೆ.\n\nನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಬಗ್ಗೆ ಏನೇ ಪ್ರಶ್ನೆ ಇದ್ದರೂ ಇಲ್ಲೇ ಕೇಳಿ.",
    [name],
  ),
  template(
    "enquiry_whatsapp_reply",
    "ta",
    "வணக்கம் {{customer_name}}, எங்கள் வெப்சைட்டில் நீங்கள் அனுப்பிய என்கொயரிக்கு நன்றி.\n\nநீங்கள் WhatsApp-இல் பதில் கேட்டதால், இங்கேயே பேசலாம். நான் Aeterna Tech Labs-இன் ஆட்டோமேட்டட் அசிஸ்டன்ட், எங்கள் டீமும் இங்கே இருக்கிறார்கள்.\n\nஉங்கள் ப்ராஜெக்ட் பற்றி எந்தக் கேள்வி இருந்தாலும் இங்கேயே கேளுங்கள்.",
    [name],
  ),
  template(
    "enquiry_whatsapp_reply",
    "te",
    "నమస్కారం {{customer_name}}, మా వెబ్‌సైట్‌లో మీరు పంపిన ఎంక్వైరీకి ధన్యవాదాలు.\n\nమీరు WhatsApp లో రిప్లై కావాలని అడిగారు, అందుకే ఇక్కడే మాట్లాడుకుందాం. నేను Aeterna Tech Labs ఆటోమేటెడ్ అసిస్టెంట్‌ని, మా టీమ్ కూడా ఇక్కడే ఉంది.\n\nమీ ప్రాజెక్ట్ గురించి ఏ ప్రశ్న ఉన్నా ఇక్కడే అడగండి.",
    [name],
  ),

  // 2. The one follow-up after the 24-hour window has closed.
  template(
    "enquiry_follow_up",
    "en",
    "Hi {{customer_name}}, we're following up on your enquiry about {{service}}.\n\nBefore we send a written scope and quote, our team needs a short call with you to understand what you need.\n\nReply here with a day and time that suits you. If you no longer need this, just let us know.",
    [name, service],
  ),
  template(
    "enquiry_follow_up",
    "hi",
    "नमस्ते {{customer_name}}, यह मैसेज आपकी पूछताछ के बारे में है।\n\nलिखित स्कोप और कोटेशन भेजने से पहले, हमारी टीम आपकी ज़रूरत समझने के लिए आपसे एक छोटी कॉल करना चाहती है।\n\nआपके लिए कौन-सा दिन और समय ठीक रहेगा, यहां बताएं। अगर अब इसकी ज़रूरत नहीं है, तो वह भी बता दें।",
    [name],
  ),
  template(
    "enquiry_follow_up",
    "kn",
    "ನಮಸ್ಕಾರ {{customer_name}}, ಈ ಮೆಸೇಜ್ ನಿಮ್ಮ ಎನ್‌ಕ್ವೈರಿ ಬಗ್ಗೆ.\n\nಸ್ಕೋಪ್ ಮತ್ತು ಕೊಟೇಶನ್ ಕಳುಹಿಸುವ ಮೊದಲು, ನಿಮಗೆ ಏನು ಬೇಕು ಎಂದು ಅರ್ಥಮಾಡಿಕೊಳ್ಳಲು ನಮ್ಮ ಟೀಮ್ ನಿಮ್ಮ ಜೊತೆ ಒಂದು ಚಿಕ್ಕ ಕಾಲ್ ಮಾಡಬೇಕು.\n\nನಿಮಗೆ ಯಾವ ದಿನ, ಯಾವ ಸಮಯ ಸರಿಹೋಗುತ್ತದೆ ಎಂದು ಇಲ್ಲಿ ತಿಳಿಸಿ. ಈಗ ಇದರ ಅಗತ್ಯ ಇಲ್ಲದಿದ್ದರೆ, ಅದನ್ನೂ ತಿಳಿಸಿ.",
    [name],
  ),
  template(
    "enquiry_follow_up",
    "ta",
    "வணக்கம் {{customer_name}}, இது உங்கள் என்கொயரி பற்றிய மெசேஜ்.\n\nஸ்கோப் மற்றும் கொட்டேஷன் அனுப்புவதற்கு முன், உங்களுக்கு என்ன தேவை என்பதைப் புரிந்துகொள்ள எங்கள் டீம் உங்களுடன் ஒரு சிறிய கால் பேச வேண்டும்.\n\nஉங்களுக்கு எந்த நாள், எந்த நேரம் வசதி என்று இங்கே சொல்லுங்கள். இப்போது இது தேவையில்லை என்றால், அதையும் சொல்லுங்கள்.",
    [name],
  ),
  template(
    "enquiry_follow_up",
    "te",
    "నమస్కారం {{customer_name}}, ఈ మెసేజ్ మీ ఎంక్వైరీ గురించి.\n\nస్కోప్, కొటేషన్ పంపే ముందు, మీకు ఏం కావాలో అర్థం చేసుకోవడానికి మా టీమ్ మీతో ఒక చిన్న కాల్ మాట్లాడాలి.\n\nమీకు ఏ రోజు, ఏ టైమ్ వీలవుతుందో ఇక్కడ చెప్పండి. ఇప్పుడు ఇది అవసరం లేకపోతే, అది కూడా చెప్పండి.",
    [name],
  ),

  // 3. Discovery call booked.
  template(
    "discovery_call_confirmed",
    "en",
    "Hi {{customer_name}}, your call with Aeterna Tech Labs is confirmed.\n\n*When:* {{call_time}}\n*With:* {{staff_name}}\n\nThe Microsoft Teams link is in the calendar invite sent to your email. Reply here if you need to change the time.",
    [name, callTime, staff],
  ),
  template(
    "discovery_call_confirmed",
    "hi",
    "नमस्ते {{customer_name}}, Aeterna Tech Labs के साथ आपकी कॉल कन्फ़र्म हो गई है।\n\n*समय:* {{call_time}}\n*किसके साथ:* {{staff_name}}\n\nMicrosoft Teams का लिंक आपके ईमेल पर भेजे गए कैलेंडर इनवाइट में है। समय बदलना हो तो यहां रिप्लाई करें।",
    [name, callTime, staff],
  ),
  template(
    "discovery_call_confirmed",
    "kn",
    "ನಮಸ್ಕಾರ {{customer_name}}, Aeterna Tech Labs ಜೊತೆ ನಿಮ್ಮ ಕಾಲ್ ಕನ್ಫರ್ಮ್ ಆಗಿದೆ.\n\n*ಸಮಯ:* {{call_time}}\n*ಯಾರ ಜೊತೆ:* {{staff_name}}\n\nMicrosoft Teams ಲಿಂಕ್ ನಿಮ್ಮ ಇಮೇಲ್‌ಗೆ ಕಳುಹಿಸಿರುವ ಕ್ಯಾಲೆಂಡರ್ ಇನ್ವೈಟ್‌ನಲ್ಲಿದೆ. ಸಮಯ ಬದಲಾಯಿಸಬೇಕಿದ್ದರೆ ಇಲ್ಲಿ ರಿಪ್ಲೈ ಮಾಡಿ.",
    [name, callTime, staff],
  ),
  template(
    "discovery_call_confirmed",
    "ta",
    "வணக்கம் {{customer_name}}, Aeterna Tech Labs உடன் உங்கள் கால் கன்ஃபர்ம் ஆகிவிட்டது.\n\n*நேரம்:* {{call_time}}\n*யாருடன்:* {{staff_name}}\n\nMicrosoft Teams லிங்க் உங்கள் இமெயிலுக்கு அனுப்பிய காலண்டர் இன்வைட்டில் உள்ளது. நேரத்தை மாற்ற வேண்டுமென்றால் இங்கே ரிப்ளை செய்யுங்கள்.",
    [name, callTime, staff],
  ),
  template(
    "discovery_call_confirmed",
    "te",
    "నమస్కారం {{customer_name}}, Aeterna Tech Labs తో మీ కాల్ కన్ఫర్మ్ అయింది.\n\n*టైమ్:* {{call_time}}\n*ఎవరితో:* {{staff_name}}\n\nMicrosoft Teams లింక్ మీ ఈమెయిల్‌కు పంపిన క్యాలెండర్ ఇన్వైట్‌లో ఉంది. టైమ్ మార్చాలంటే ఇక్కడ రిప్లై చేయండి.",
    [name, callTime, staff],
  ),

  // 4. Reminder before the call.
  template(
    "discovery_call_reminder",
    "en",
    "Hi {{customer_name}}, a reminder about your call with Aeterna Tech Labs.\n\n*When:* {{call_time}}\n\nThe Microsoft Teams link is in the calendar invite sent to your email. Reply here if you can't make it.",
    [name, callTime],
  ),
  template(
    "discovery_call_reminder",
    "hi",
    "नमस्ते {{customer_name}}, Aeterna Tech Labs के साथ आपकी कॉल का रिमाइंडर।\n\n*समय:* {{call_time}}\n\nMicrosoft Teams का लिंक आपके ईमेल पर भेजे गए कैलेंडर इनवाइट में है। अगर आप नहीं जुड़ पाएंगे, तो यहां रिप्लाई करें।",
    [name, callTime],
  ),
  template(
    "discovery_call_reminder",
    "kn",
    "ನಮಸ್ಕಾರ {{customer_name}}, Aeterna Tech Labs ಜೊತೆ ನಿಮ್ಮ ಕಾಲ್ ಬಗ್ಗೆ ಒಂದು ರಿಮೈಂಡರ್.\n\n*ಸಮಯ:* {{call_time}}\n\nMicrosoft Teams ಲಿಂಕ್ ನಿಮ್ಮ ಇಮೇಲ್‌ಗೆ ಕಳುಹಿಸಿರುವ ಕ್ಯಾಲೆಂಡರ್ ಇನ್ವೈಟ್‌ನಲ್ಲಿದೆ. ಜಾಯಿನ್ ಆಗಲು ಆಗದಿದ್ದರೆ ಇಲ್ಲಿ ರಿಪ್ಲೈ ಮಾಡಿ.",
    [name, callTime],
  ),
  template(
    "discovery_call_reminder",
    "ta",
    "வணக்கம் {{customer_name}}, Aeterna Tech Labs உடன் உங்கள் கால் பற்றிய ரிமைண்டர்.\n\n*நேரம்:* {{call_time}}\n\nMicrosoft Teams லிங்க் உங்கள் இமெயிலுக்கு அனுப்பிய காலண்டர் இன்வைட்டில் உள்ளது. கலந்துகொள்ள முடியவில்லை என்றால் இங்கே ரிப்ளை செய்யுங்கள்.",
    [name, callTime],
  ),
  template(
    "discovery_call_reminder",
    "te",
    "నమస్కారం {{customer_name}}, Aeterna Tech Labs తో మీ కాల్ గురించి రిమైండర్.\n\n*టైమ్:* {{call_time}}\n\nMicrosoft Teams లింక్ మీ ఈమెయిల్‌కు పంపిన క్యాలెండర్ ఇన్వైట్‌లో ఉంది. జాయిన్ అవ్వలేకపోతే ఇక్కడ రిప్లై చేయండి.",
    [name, callTime],
  ),
];
