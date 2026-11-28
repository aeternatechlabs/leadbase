# WhatsApp templates (approved 29 Nov 2026)

There are four templates, each in English, Hindi, Kannada, Tamil and Telugu, so 20 go to Meta. The seed loads them as drafts; an admin submits them from the templates screen. Every rule below comes from Meta's documentation, read on 28 Nov 2026 (sources at the end).

## Languages

The AI replies in the customer's own language in any of Sarvam's 12 languages (§2), Tamil and Telugu included, with no template needed. Templates matter only for messages the business starts: the first reply to a website lead who chose WhatsApp, and messages after the 24-hour window closes.

Bengaluru, Census 2011 (Table C-16), mother tongue: Kannada 42.1%, Tamil 16.3%, Telugu 13.7%, Urdu 13.0%, Hindi 4.6%. Tamil and Telugu are each about three times Hindi in the city. The plan (§2) lists EN/HI/KN. **Decision (owner, 29 Nov 2026): add Tamil (`ta`) and Telugu (`te`).** Both are on Meta's supported list and among Sarvam's 12. Templates cost nothing until sent. Hindi stays because the website serves "businesses across India".

Not added:

- Urdu: not among Sarvam's 12, so the AI could not carry on the conversation in it.
- Malayalam and the others: each under 3% in Bengaluru.

A contact whose language has no template gets the English version.

## Decisions and why

| Decision                                                   | Reason                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Language codes `en`, `hi`, `kn`, `ta`, `te`                | All on Meta's supported list. Templates in different languages share one name, and each counts toward the template limit.                                                                                                                                                                                      |
| All four templates are **Utility**                         | Meta's rule for Utility: no promotional or persuasive content, and the message must be specific to the customer's own request. Each template is about the customer's own enquiry or booking. Words like "free", "offer" and "discount" are left out, because persuasive wording moves a template to Marketing. |
| Meta may still re-categorise a template                    | Since 9 Apr 2025, Meta moves a template to Marketing on its own if the content reads as marketing. The CRM stores and shows the category Meta returns. `enquiry_follow_up` carries the most risk. A Marketing send costs ₹0.8631 instead of ₹0.115 (§19).                                                      |
| Named variables (`{{customer_name}}`), not `{{1}}`         | Meta supports both. Named variables can't be sent in the wrong order, and reviewers can read them. Every variable has a sample value, which Meta requires.                                                                                                                                                     |
| No template starts or ends with a variable                 | Meta rejects templates that do.                                                                                                                                                                                                                                                                                |
| STOP goes in the footer                                    | Footers are limited to 60 characters. It keeps the opt-out on every template without lengthening the body. STOP matches the opt-out keywords in §11.2.                                                                                                                                                         |
| `enquiry_whatsapp_reply` says it is an automated assistant | This is the AI disclosure in §3.3.                                                                                                                                                                                                                                                                             |
| No buttons or media                                        | Plain text is approved fastest and needs no media hosting. Buttons can be added later in a new template version.                                                                                                                                                                                               |

---

## 1. `enquiry_whatsapp_reply`: first reply to a website enquiry where the customer chose WhatsApp

This fits Meta's Utility use case "Continue a conversation on WhatsApp": the customer asked, on the website form, to be answered on WhatsApp. It is sent only to contacts with a `whatsapp` consent (§3.5).

Variables: `customer_name` (sample: Priya), `service` (sample: a mobile app)

**en**

> Hi {{customer_name}}, thank you for your enquiry about {{service}} on our website. You asked us to reply on WhatsApp, so we'll continue here. I'm the Aeterna Tech Labs automated assistant, and our team is here too. Reply with any questions about your project.

**hi**

> नमस्ते {{customer_name}}, हमारी वेबसाइट पर {{service}} के बारे में पूछताछ करने के लिए धन्यवाद। आपने WhatsApp पर जवाब माँगा था, इसलिए हम यहीं बात आगे बढ़ाएँगे। मैं Aeterna Tech Labs का स्वचालित सहायक हूँ, और हमारी टीम भी यहाँ है। अपने प्रोजेक्ट से जुड़ा कोई भी सवाल यहाँ पूछें।

**kn**

> ನಮಸ್ಕಾರ {{customer_name}}, ನಮ್ಮ ವೆಬ್‌ಸೈಟ್‌ನಲ್ಲಿ {{service}} ಕುರಿತು ವಿಚಾರಿಸಿದ್ದಕ್ಕೆ ಧನ್ಯವಾದಗಳು. ನೀವು WhatsApp ನಲ್ಲಿ ಉತ್ತರ ಕೇಳಿದ್ದರಿಂದ, ನಾವು ಇಲ್ಲಿಯೇ ಮುಂದುವರಿಸುತ್ತೇವೆ. ನಾನು Aeterna Tech Labs ನ ಸ್ವಯಂಚಾಲಿತ ಸಹಾಯಕ, ನಮ್ಮ ತಂಡವೂ ಇಲ್ಲಿದೆ. ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಕುರಿತು ಯಾವುದೇ ಪ್ರಶ್ನೆಯನ್ನು ಇಲ್ಲಿ ಕೇಳಿ.

**ta**

> வணக்கம் {{customer_name}}, எங்கள் இணையதளத்தில் {{service}} பற்றி விசாரித்ததற்கு நன்றி. நீங்கள் WhatsApp-இல் பதில் கேட்டிருந்ததால், இங்கேயே தொடர்கிறோம். நான் Aeterna Tech Labs-இன் தானியங்கி உதவியாளர், எங்கள் குழுவும் இங்கே உள்ளது. உங்கள் திட்டம் குறித்த எந்தக் கேள்வியையும் இங்கே கேளுங்கள்.

**te**

> నమస్కారం {{customer_name}}, మా వెబ్‌సైట్‌లో {{service}} గురించి విచారించినందుకు ధన్యవాదాలు. మీరు WhatsApp లో సమాధానం కోరినందున, మేము ఇక్కడే కొనసాగిస్తాము. నేను Aeterna Tech Labs యొక్క ఆటోమేటెడ్ సహాయకుడిని, మా బృందం కూడా ఇక్కడ ఉంది. మీ ప్రాజెక్ట్ గురించి ఏ ప్రశ్నైనా ఇక్కడ అడగండి.

## 2. `enquiry_follow_up`: team follow-up after the 24-hour window has closed

Variables: `customer_name` (sample: Priya), `service` (sample: a mobile app)

**en**

> Hi {{customer_name}}, we're following up on your enquiry about {{service}}. To prepare your written scope and quote, our team needs a short discovery call with you. Reply here with a day and time that suits you.

**hi**

> नमस्ते {{customer_name}}, हम {{service}} के बारे में आपकी पूछताछ पर आगे बात कर रहे हैं। आपके लिए लिखित स्कोप और कोटेशन तैयार करने के लिए हमारी टीम को आपके साथ एक छोटी डिस्कवरी कॉल करनी है। आपके लिए सुविधाजनक दिन और समय यहाँ बताएँ।

**kn**

> ನಮಸ್ಕಾರ {{customer_name}}, {{service}} ಕುರಿತ ನಿಮ್ಮ ವಿಚಾರಣೆಯ ಬಗ್ಗೆ ನಾವು ಮುಂದುವರಿಯುತ್ತಿದ್ದೇವೆ. ನಿಮಗಾಗಿ ಲಿಖಿತ ಸ್ಕೋಪ್ ಮತ್ತು ಕೊಟೇಶನ್ ಸಿದ್ಧಪಡಿಸಲು, ನಮ್ಮ ತಂಡಕ್ಕೆ ನಿಮ್ಮೊಂದಿಗೆ ಒಂದು ಚಿಕ್ಕ ಡಿಸ್ಕವರಿ ಕರೆ ಬೇಕು. ನಿಮಗೆ ಅನುಕೂಲವಾದ ದಿನ ಮತ್ತು ಸಮಯವನ್ನು ಇಲ್ಲಿ ತಿಳಿಸಿ.

**ta**

> வணக்கம் {{customer_name}}, {{service}} பற்றிய உங்கள் விசாரணை குறித்து தொடர்பு கொள்கிறோம். உங்களுக்கான எழுத்துப்பூர்வ திட்ட வரம்பு மற்றும் விலைப்புள்ளியைத் தயாரிக்க, எங்கள் குழுவுக்கு உங்களுடன் ஒரு சிறிய டிஸ்கவரி அழைப்பு தேவை. உங்களுக்கு வசதியான நாளையும் நேரத்தையும் இங்கே தெரிவியுங்கள்.

**te**

> నమస్కారం {{customer_name}}, {{service}} గురించి మీ విచారణపై మేము మళ్ళీ సంప్రదిస్తున్నాము. మీ కోసం లిఖిత స్కోప్ మరియు కొటేషన్ సిద్ధం చేయడానికి, మా బృందానికి మీతో ఒక చిన్న డిస్కవరీ కాల్ అవసరం. మీకు అనుకూలమైన రోజు మరియు సమయాన్ని ఇక్కడ తెలియజేయండి.

## 3. `discovery_call_confirmed`: discovery call booked

Booking creates an Outlook event with a Teams link and invites the customer by email (§11.6, Phase 8). In Phase 3 the team sends this template by hand from the inbox.

Variables: `customer_name` (sample: Priya), `call_time` (sample: Tue 1 Dec, 4:30 PM IST), `staff_name` (sample: Arun)

**en**

> Hi {{customer_name}}, your discovery call with Aeterna Tech Labs is confirmed for {{call_time}} with {{staff_name}}. The Microsoft Teams link is in the calendar invite sent to your email. Reply here if you need to change the time.

**hi**

> नमस्ते {{customer_name}}, Aeterna Tech Labs के साथ आपकी डिस्कवरी कॉल {{call_time}} पर {{staff_name}} के साथ तय हो गई है। Microsoft Teams लिंक आपके ईमेल पर भेजे गए कैलेंडर आमंत्रण में है। समय बदलना हो तो यहाँ जवाब दें।

**kn**

> ನಮಸ್ಕಾರ {{customer_name}}, Aeterna Tech Labs ಜೊತೆಗಿನ ನಿಮ್ಮ ಡಿಸ್ಕವರಿ ಕರೆ {{call_time}} ಕ್ಕೆ {{staff_name}} ಅವರೊಂದಿಗೆ ದೃಢಪಟ್ಟಿದೆ. Microsoft Teams ಲಿಂಕ್ ನಿಮ್ಮ ಇಮೇಲ್‌ಗೆ ಕಳುಹಿಸಿದ ಕ್ಯಾಲೆಂಡರ್ ಆಹ್ವಾನದಲ್ಲಿದೆ. ಸಮಯ ಬದಲಾಯಿಸಬೇಕಿದ್ದರೆ ಇಲ್ಲಿ ಉತ್ತರಿಸಿ.

**ta**

> வணக்கம் {{customer_name}}, Aeterna Tech Labs உடனான உங்கள் டிஸ்கவரி அழைப்பு {{call_time}} அன்று {{staff_name}} உடன் உறுதி செய்யப்பட்டுள்ளது. Microsoft Teams இணைப்பு உங்கள் மின்னஞ்சலுக்கு அனுப்பப்பட்ட காலண்டர் அழைப்பில் உள்ளது. நேரத்தை மாற்ற வேண்டுமெனில் இங்கே பதில் அளியுங்கள்.

**te**

> నమస్కారం {{customer_name}}, Aeterna Tech Labs తో మీ డిస్కవరీ కాల్ {{call_time}} కి {{staff_name}} తో ఖరారైంది. Microsoft Teams లింక్ మీ ఇమెయిల్‌కు పంపిన క్యాలెండర్ ఆహ్వానంలో ఉంది. సమయం మార్చాలంటే ఇక్కడ సమాధానం ఇవ్వండి.

## 4. `discovery_call_reminder`: reminder before the call

Variables: `customer_name` (sample: Priya), `call_time` (sample: Tue 1 Dec, 4:30 PM IST)

**en**

> Hi {{customer_name}}, this is a reminder of your discovery call with Aeterna Tech Labs at {{call_time}}. The Microsoft Teams link is in the calendar invite sent to your email. Reply here if you can't make it.

**hi**

> नमस्ते {{customer_name}}, याद दिला दें कि Aeterna Tech Labs के साथ आपकी डिस्कवरी कॉल {{call_time}} पर है। Microsoft Teams लिंक आपके ईमेल पर भेजे गए कैलेंडर आमंत्रण में है। अगर आप शामिल न हो पाएँ तो यहाँ जवाब दें।

**kn**

> ನಮಸ್ಕಾರ {{customer_name}}, Aeterna Tech Labs ಜೊತೆಗಿನ ನಿಮ್ಮ ಡಿಸ್ಕವರಿ ಕರೆ {{call_time}} ಕ್ಕೆ ಇದೆ ಎಂದು ನೆನಪಿಸುತ್ತಿದ್ದೇವೆ. Microsoft Teams ಲಿಂಕ್ ನಿಮ್ಮ ಇಮೇಲ್‌ಗೆ ಕಳುಹಿಸಿದ ಕ್ಯಾಲೆಂಡರ್ ಆಹ್ವಾನದಲ್ಲಿದೆ. ಬರಲು ಸಾಧ್ಯವಾಗದಿದ್ದರೆ ಇಲ್ಲಿ ಉತ್ತರಿಸಿ.

**ta**

> வணக்கம் {{customer_name}}, Aeterna Tech Labs உடனான உங்கள் டிஸ்கவரி அழைப்பு {{call_time}} அன்று உள்ளது என்பதை நினைவூட்டுகிறோம். Microsoft Teams இணைப்பு உங்கள் மின்னஞ்சலுக்கு அனுப்பப்பட்ட காலண்டர் அழைப்பில் உள்ளது. கலந்துகொள்ள முடியாவிட்டால் இங்கே பதில் அளியுங்கள்.

**te**

> నమస్కారం {{customer_name}}, Aeterna Tech Labs తో మీ డిస్కవరీ కాల్ {{call_time}} కి ఉందని గుర్తు చేస్తున్నాము. Microsoft Teams లింక్ మీ ఇమెయిల్‌కు పంపిన క్యాలెండర్ ఆహ్వానంలో ఉంది. మీరు హాజరు కాలేకపోతే ఇక్కడ సమాధానం ఇవ్వండి.

## Footer (all templates)

| Language | Footer                            |
| -------- | --------------------------------- |
| en       | Reply STOP to stop messages       |
| hi       | संदेश बंद करने के लिए STOP लिखें         |
| kn       | ಸಂದೇಶ ನಿಲ್ಲಿಸಲು STOP ಎಂದು ಕಳುಹಿಸಿ      |
| ta       | செய்திகளை நிறுத்த STOP என அனுப்புங்கள் |
| te       | సందేశాలు ఆపడానికి STOP అని పంపండి        |

---

**Translations:** the Hindi, Kannada, Tamil and Telugu text has not yet been read by a native speaker. Meta does not translate templates; correct a template by editing it and resubmitting.

## Sources

- Template fundamentals (categories, languages, named parameters): https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview
- Template categorisation (Utility criteria, automatic re-categorisation): https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization
- Template review (rejection reasons, samples): https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review
- Supported languages: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/supported-languages
- Bengaluru mother tongues, Census 2011 Table C-16: https://censusindia.gov.in/nada/index.php/catalog/10255
