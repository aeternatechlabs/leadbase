import type { TemplateInput } from "./service.js";

// The 20 templates approved by the owner on 29 Nov 2026 (docs/whatsapp/templates.md): 4 templates in
// en, hi, kn, ta and te. Generated from that file; edit the doc and regenerate rather than editing here.

export const approvedTemplates: TemplateInput[] = [
  {
    name: "enquiry_whatsapp_reply",
    language: "en",
    category: "UTILITY",
    body: "Hi {{customer_name}}, thank you for your enquiry about {{service}} on our website. You asked us to reply on WhatsApp, so we'll continue here. I'm the Aeterna Tech Labs automated assistant, and our team is here too. Reply with any questions about your project.",
    footer: "Reply STOP to stop messages",
    variables: [
      {
        name: "customer_name",
        example: "Priya",
      },
      {
        name: "service",
        example: "a mobile app",
      },
    ],
  },
  {
    name: "enquiry_whatsapp_reply",
    language: "hi",
    category: "UTILITY",
    body: "नमस्ते {{customer_name}}, हमारी वेबसाइट पर {{service}} के बारे में पूछताछ करने के लिए धन्यवाद। आपने WhatsApp पर जवाब माँगा था, इसलिए हम यहीं बात आगे बढ़ाएँगे। मैं Aeterna Tech Labs का स्वचालित सहायक हूँ, और हमारी टीम भी यहाँ है। अपने प्रोजेक्ट से जुड़ा कोई भी सवाल यहाँ पूछें।",
    footer: "संदेश बंद करने के लिए STOP लिखें",
    variables: [
      {
        name: "customer_name",
        example: "Priya",
      },
      {
        name: "service",
        example: "a mobile app",
      },
    ],
  },
  {
    name: "enquiry_whatsapp_reply",
    language: "kn",
    category: "UTILITY",
    body: "ನಮಸ್ಕಾರ {{customer_name}}, ನಮ್ಮ ವೆಬ್‌ಸೈಟ್‌ನಲ್ಲಿ {{service}} ಕುರಿತು ವಿಚಾರಿಸಿದ್ದಕ್ಕೆ ಧನ್ಯವಾದಗಳು. ನೀವು WhatsApp ನಲ್ಲಿ ಉತ್ತರ ಕೇಳಿದ್ದರಿಂದ, ನಾವು ಇಲ್ಲಿಯೇ ಮುಂದುವರಿಸುತ್ತೇವೆ. ನಾನು Aeterna Tech Labs ನ ಸ್ವಯಂಚಾಲಿತ ಸಹಾಯಕ, ನಮ್ಮ ತಂಡವೂ ಇಲ್ಲಿದೆ. ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಕುರಿತು ಯಾವುದೇ ಪ್ರಶ್ನೆಯನ್ನು ಇಲ್ಲಿ ಕೇಳಿ.",
    footer: "ಸಂದೇಶ ನಿಲ್ಲಿಸಲು STOP ಎಂದು ಕಳುಹಿಸಿ",
    variables: [
      {
        name: "customer_name",
        example: "Priya",
      },
      {
        name: "service",
        example: "a mobile app",
      },
    ],
  },
  {
    name: "enquiry_whatsapp_reply",
    language: "ta",
    category: "UTILITY",
    body: "வணக்கம் {{customer_name}}, எங்கள் இணையதளத்தில் {{service}} பற்றி விசாரித்ததற்கு நன்றி. நீங்கள் WhatsApp-இல் பதில் கேட்டிருந்ததால், இங்கேயே தொடர்கிறோம். நான் Aeterna Tech Labs-இன் தானியங்கி உதவியாளர், எங்கள் குழுவும் இங்கே உள்ளது. உங்கள் திட்டம் குறித்த எந்தக் கேள்வியையும் இங்கே கேளுங்கள்.",
    footer: "செய்திகளை நிறுத்த STOP என அனுப்புங்கள்",
    variables: [
      {
        name: "customer_name",
        example: "Priya",
      },
      {
        name: "service",
        example: "a mobile app",
      },
    ],
  },
  {
    name: "enquiry_whatsapp_reply",
    language: "te",
    category: "UTILITY",
    body: "నమస్కారం {{customer_name}}, మా వెబ్‌సైట్‌లో {{service}} గురించి విచారించినందుకు ధన్యవాదాలు. మీరు WhatsApp లో సమాధానం కోరినందున, మేము ఇక్కడే కొనసాగిస్తాము. నేను Aeterna Tech Labs యొక్క ఆటోమేటెడ్ సహాయకుడిని, మా బృందం కూడా ఇక్కడ ఉంది. మీ ప్రాజెక్ట్ గురించి ఏ ప్రశ్నైనా ఇక్కడ అడగండి.",
    footer: "సందేశాలు ఆపడానికి STOP అని పంపండి",
    variables: [
      {
        name: "customer_name",
        example: "Priya",
      },
      {
        name: "service",
        example: "a mobile app",
      },
    ],
  },
  {
    name: "enquiry_follow_up",
    language: "en",
    category: "UTILITY",
    body: "Hi {{customer_name}}, we're following up on your enquiry about {{service}}. To prepare your written scope and quote, our team needs a short discovery call with you. Reply here with a day and time that suits you.",
    footer: "Reply STOP to stop messages",
    variables: [
      {
        name: "customer_name",
        example: "Priya",
      },
      {
        name: "service",
        example: "a mobile app",
      },
    ],
  },
  {
    name: "enquiry_follow_up",
    language: "hi",
    category: "UTILITY",
    body: "नमस्ते {{customer_name}}, हम {{service}} के बारे में आपकी पूछताछ पर आगे बात कर रहे हैं। आपके लिए लिखित स्कोप और कोटेशन तैयार करने के लिए हमारी टीम को आपके साथ एक छोटी डिस्कवरी कॉल करनी है। आपके लिए सुविधाजनक दिन और समय यहाँ बताएँ।",
    footer: "संदेश बंद करने के लिए STOP लिखें",
    variables: [
      {
        name: "customer_name",
        example: "Priya",
      },
      {
        name: "service",
        example: "a mobile app",
      },
    ],
  },
  {
    name: "enquiry_follow_up",
    language: "kn",
    category: "UTILITY",
    body: "ನಮಸ್ಕಾರ {{customer_name}}, {{service}} ಕುರಿತ ನಿಮ್ಮ ವಿಚಾರಣೆಯ ಬಗ್ಗೆ ನಾವು ಮುಂದುವರಿಯುತ್ತಿದ್ದೇವೆ. ನಿಮಗಾಗಿ ಲಿಖಿತ ಸ್ಕೋಪ್ ಮತ್ತು ಕೊಟೇಶನ್ ಸಿದ್ಧಪಡಿಸಲು, ನಮ್ಮ ತಂಡಕ್ಕೆ ನಿಮ್ಮೊಂದಿಗೆ ಒಂದು ಚಿಕ್ಕ ಡಿಸ್ಕವರಿ ಕರೆ ಬೇಕು. ನಿಮಗೆ ಅನುಕೂಲವಾದ ದಿನ ಮತ್ತು ಸಮಯವನ್ನು ಇಲ್ಲಿ ತಿಳಿಸಿ.",
    footer: "ಸಂದೇಶ ನಿಲ್ಲಿಸಲು STOP ಎಂದು ಕಳುಹಿಸಿ",
    variables: [
      {
        name: "customer_name",
        example: "Priya",
      },
      {
        name: "service",
        example: "a mobile app",
      },
    ],
  },
  {
    name: "enquiry_follow_up",
    language: "ta",
    category: "UTILITY",
    body: "வணக்கம் {{customer_name}}, {{service}} பற்றிய உங்கள் விசாரணை குறித்து தொடர்பு கொள்கிறோம். உங்களுக்கான எழுத்துப்பூர்வ திட்ட வரம்பு மற்றும் விலைப்புள்ளியைத் தயாரிக்க, எங்கள் குழுவுக்கு உங்களுடன் ஒரு சிறிய டிஸ்கவரி அழைப்பு தேவை. உங்களுக்கு வசதியான நாளையும் நேரத்தையும் இங்கே தெரிவியுங்கள்.",
    footer: "செய்திகளை நிறுத்த STOP என அனுப்புங்கள்",
    variables: [
      {
        name: "customer_name",
        example: "Priya",
      },
      {
        name: "service",
        example: "a mobile app",
      },
    ],
  },
  {
    name: "enquiry_follow_up",
    language: "te",
    category: "UTILITY",
    body: "నమస్కారం {{customer_name}}, {{service}} గురించి మీ విచారణపై మేము మళ్ళీ సంప్రదిస్తున్నాము. మీ కోసం లిఖిత స్కోప్ మరియు కొటేషన్ సిద్ధం చేయడానికి, మా బృందానికి మీతో ఒక చిన్న డిస్కవరీ కాల్ అవసరం. మీకు అనుకూలమైన రోజు మరియు సమయాన్ని ఇక్కడ తెలియజేయండి.",
    footer: "సందేశాలు ఆపడానికి STOP అని పంపండి",
    variables: [
      {
        name: "customer_name",
        example: "Priya",
      },
      {
        name: "service",
        example: "a mobile app",
      },
    ],
  },
  {
    name: "discovery_call_confirmed",
    language: "en",
    category: "UTILITY",
    body: "Hi {{customer_name}}, your discovery call with Aeterna Tech Labs is confirmed for {{call_time}} with {{staff_name}}. The Microsoft Teams link is in the calendar invite sent to your email. Reply here if you need to change the time.",
    footer: "Reply STOP to stop messages",
    variables: [
      {
        name: "customer_name",
        example: "Priya",
      },
      {
        name: "call_time",
        example: "Tue 1 Dec, 4:30 PM IST",
      },
      {
        name: "staff_name",
        example: "Arun",
      },
    ],
  },
  {
    name: "discovery_call_confirmed",
    language: "hi",
    category: "UTILITY",
    body: "नमस्ते {{customer_name}}, Aeterna Tech Labs के साथ आपकी डिस्कवरी कॉल {{call_time}} पर {{staff_name}} के साथ तय हो गई है। Microsoft Teams लिंक आपके ईमेल पर भेजे गए कैलेंडर आमंत्रण में है। समय बदलना हो तो यहाँ जवाब दें।",
    footer: "संदेश बंद करने के लिए STOP लिखें",
    variables: [
      {
        name: "customer_name",
        example: "Priya",
      },
      {
        name: "call_time",
        example: "Tue 1 Dec, 4:30 PM IST",
      },
      {
        name: "staff_name",
        example: "Arun",
      },
    ],
  },
  {
    name: "discovery_call_confirmed",
    language: "kn",
    category: "UTILITY",
    body: "ನಮಸ್ಕಾರ {{customer_name}}, Aeterna Tech Labs ಜೊತೆಗಿನ ನಿಮ್ಮ ಡಿಸ್ಕವರಿ ಕರೆ {{call_time}} ಕ್ಕೆ {{staff_name}} ಅವರೊಂದಿಗೆ ದೃಢಪಟ್ಟಿದೆ. Microsoft Teams ಲಿಂಕ್ ನಿಮ್ಮ ಇಮೇಲ್‌ಗೆ ಕಳುಹಿಸಿದ ಕ್ಯಾಲೆಂಡರ್ ಆಹ್ವಾನದಲ್ಲಿದೆ. ಸಮಯ ಬದಲಾಯಿಸಬೇಕಿದ್ದರೆ ಇಲ್ಲಿ ಉತ್ತರಿಸಿ.",
    footer: "ಸಂದೇಶ ನಿಲ್ಲಿಸಲು STOP ಎಂದು ಕಳುಹಿಸಿ",
    variables: [
      {
        name: "customer_name",
        example: "Priya",
      },
      {
        name: "call_time",
        example: "Tue 1 Dec, 4:30 PM IST",
      },
      {
        name: "staff_name",
        example: "Arun",
      },
    ],
  },
  {
    name: "discovery_call_confirmed",
    language: "ta",
    category: "UTILITY",
    body: "வணக்கம் {{customer_name}}, Aeterna Tech Labs உடனான உங்கள் டிஸ்கவரி அழைப்பு {{call_time}} அன்று {{staff_name}} உடன் உறுதி செய்யப்பட்டுள்ளது. Microsoft Teams இணைப்பு உங்கள் மின்னஞ்சலுக்கு அனுப்பப்பட்ட காலண்டர் அழைப்பில் உள்ளது. நேரத்தை மாற்ற வேண்டுமெனில் இங்கே பதில் அளியுங்கள்.",
    footer: "செய்திகளை நிறுத்த STOP என அனுப்புங்கள்",
    variables: [
      {
        name: "customer_name",
        example: "Priya",
      },
      {
        name: "call_time",
        example: "Tue 1 Dec, 4:30 PM IST",
      },
      {
        name: "staff_name",
        example: "Arun",
      },
    ],
  },
  {
    name: "discovery_call_confirmed",
    language: "te",
    category: "UTILITY",
    body: "నమస్కారం {{customer_name}}, Aeterna Tech Labs తో మీ డిస్కవరీ కాల్ {{call_time}} కి {{staff_name}} తో ఖరారైంది. Microsoft Teams లింక్ మీ ఇమెయిల్‌కు పంపిన క్యాలెండర్ ఆహ్వానంలో ఉంది. సమయం మార్చాలంటే ఇక్కడ సమాధానం ఇవ్వండి.",
    footer: "సందేశాలు ఆపడానికి STOP అని పంపండి",
    variables: [
      {
        name: "customer_name",
        example: "Priya",
      },
      {
        name: "call_time",
        example: "Tue 1 Dec, 4:30 PM IST",
      },
      {
        name: "staff_name",
        example: "Arun",
      },
    ],
  },
  {
    name: "discovery_call_reminder",
    language: "en",
    category: "UTILITY",
    body: "Hi {{customer_name}}, this is a reminder of your discovery call with Aeterna Tech Labs at {{call_time}}. The Microsoft Teams link is in the calendar invite sent to your email. Reply here if you can't make it.",
    footer: "Reply STOP to stop messages",
    variables: [
      {
        name: "customer_name",
        example: "Priya",
      },
      {
        name: "call_time",
        example: "Tue 1 Dec, 4:30 PM IST",
      },
    ],
  },
  {
    name: "discovery_call_reminder",
    language: "hi",
    category: "UTILITY",
    body: "नमस्ते {{customer_name}}, याद दिला दें कि Aeterna Tech Labs के साथ आपकी डिस्कवरी कॉल {{call_time}} पर है। Microsoft Teams लिंक आपके ईमेल पर भेजे गए कैलेंडर आमंत्रण में है। अगर आप शामिल न हो पाएँ तो यहाँ जवाब दें।",
    footer: "संदेश बंद करने के लिए STOP लिखें",
    variables: [
      {
        name: "customer_name",
        example: "Priya",
      },
      {
        name: "call_time",
        example: "Tue 1 Dec, 4:30 PM IST",
      },
    ],
  },
  {
    name: "discovery_call_reminder",
    language: "kn",
    category: "UTILITY",
    body: "ನಮಸ್ಕಾರ {{customer_name}}, Aeterna Tech Labs ಜೊತೆಗಿನ ನಿಮ್ಮ ಡಿಸ್ಕವರಿ ಕರೆ {{call_time}} ಕ್ಕೆ ಇದೆ ಎಂದು ನೆನಪಿಸುತ್ತಿದ್ದೇವೆ. Microsoft Teams ಲಿಂಕ್ ನಿಮ್ಮ ಇಮೇಲ್‌ಗೆ ಕಳುಹಿಸಿದ ಕ್ಯಾಲೆಂಡರ್ ಆಹ್ವಾನದಲ್ಲಿದೆ. ಬರಲು ಸಾಧ್ಯವಾಗದಿದ್ದರೆ ಇಲ್ಲಿ ಉತ್ತರಿಸಿ.",
    footer: "ಸಂದೇಶ ನಿಲ್ಲಿಸಲು STOP ಎಂದು ಕಳುಹಿಸಿ",
    variables: [
      {
        name: "customer_name",
        example: "Priya",
      },
      {
        name: "call_time",
        example: "Tue 1 Dec, 4:30 PM IST",
      },
    ],
  },
  {
    name: "discovery_call_reminder",
    language: "ta",
    category: "UTILITY",
    body: "வணக்கம் {{customer_name}}, Aeterna Tech Labs உடனான உங்கள் டிஸ்கவரி அழைப்பு {{call_time}} அன்று உள்ளது என்பதை நினைவூட்டுகிறோம். Microsoft Teams இணைப்பு உங்கள் மின்னஞ்சலுக்கு அனுப்பப்பட்ட காலண்டர் அழைப்பில் உள்ளது. கலந்துகொள்ள முடியாவிட்டால் இங்கே பதில் அளியுங்கள்.",
    footer: "செய்திகளை நிறுத்த STOP என அனுப்புங்கள்",
    variables: [
      {
        name: "customer_name",
        example: "Priya",
      },
      {
        name: "call_time",
        example: "Tue 1 Dec, 4:30 PM IST",
      },
    ],
  },
  {
    name: "discovery_call_reminder",
    language: "te",
    category: "UTILITY",
    body: "నమస్కారం {{customer_name}}, Aeterna Tech Labs తో మీ డిస్కవరీ కాల్ {{call_time}} కి ఉందని గుర్తు చేస్తున్నాము. Microsoft Teams లింక్ మీ ఇమెయిల్‌కు పంపిన క్యాలెండర్ ఆహ్వానంలో ఉంది. మీరు హాజరు కాలేకపోతే ఇక్కడ సమాధానం ఇవ్వండి.",
    footer: "సందేశాలు ఆపడానికి STOP అని పంపండి",
    variables: [
      {
        name: "customer_name",
        example: "Priya",
      },
      {
        name: "call_time",
        example: "Tue 1 Dec, 4:30 PM IST",
      },
    ],
  },
];
