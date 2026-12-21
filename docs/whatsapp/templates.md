# WhatsApp templates (approved 29 Nov 2026, reworded 11 Dec 2026)

There are four templates, each in English, Hindi, Kannada, Tamil and Telugu, so 20 go to Meta. The seed (`pnpm --filter @leadbase/backend cli seed-whatsapp`) loads them as drafts, and an admin submits them from the templates screen. A draft that was never sent to Meta takes the current text when the seed runs again. Anything Meta has seen is left alone. Every rule below comes from Meta's documentation (sources at the end).

## Languages

The AI replies in the customer's own language in any of Sarvam's 12 languages (§2), Tamil and Telugu included, with no template needed. Templates matter only for messages the business starts: the first reply to a website lead who chose WhatsApp, and messages after the 24-hour window closes.

Bengaluru, Census 2011 (Table C-16), mother tongue: Kannada 42.1%, Tamil 16.3%, Telugu 13.7%, Urdu 13.0%, Hindi 4.6%. Tamil and Telugu are each about three times Hindi in the city. The plan (§2) lists EN/HI/KN. **Decision (owner, 29 Nov 2026): add Tamil (`ta`) and Telugu (`te`).** Both are on Meta's supported list and among Sarvam's 12. Templates cost nothing until sent. Hindi stays because the website serves "businesses across India".

Not added:

- Urdu: not among Sarvam's 12, so the AI could not carry on the conversation in it.
- Malayalam and the others: each under 3% in Bengaluru.

A contact whose language has no template gets the English version. The first reply to a website lead is always English, because the form doesn't ask for a language (§11.1 step 6).

## Wording (owner feedback, 11 Dec 2026)

The 29 Nov text read like formal, bookish language: words such as स्वचालित सहायक, लिखित, ಸ್ವಯಂಚಾಲಿತ ಸಹಾಯಕ, ದೃಢಪಟ್ಟಿದೆ, விலைப்புள்ளி, திட்ட வரம்பு, లిఖిత and ఖరారైంది. People don't write like that on WhatsApp. The rewrite follows the way people text in 2026:

- **Everyday words, and common English words in the local script.** For example ಎನ್‌ಕ್ವೈರಿ, ಟೀಮ್, ಕಾಲ್, ಕನ್ಫರ್ಮ್, ರಿಪ್ಲೈ, ಇನ್ವೈಟ್ in Kannada, and the same words in the other languages. These are the words a Bengaluru customer already uses for these things. The Government of India gives the same advice for Hindi: prefer common English words in Devanagari over hard formal ones, and convey the sense rather than translating word by word (Department of Official Language, O.M. 13017/1/88-OL(C) of 27 Apr 1988, and its 26 Sep 2011 circular).
- **Short sentences, one idea each, with a blank line between parts.** The details people look for (time, person) sit on their own lines in bold. Meta supports WhatsApp formatting (`*bold*`) in template text.
- **The polite "you" throughout** (आप, ನೀವು, நீங்கள், మీరు), the normal register for a business writing to a customer.
- **No `{{service}}` in the four Indian-language versions.** The service name is English text ("a mobile app"), and dropping English words with an article into a Hindi or Kannada sentence reads badly. The English version keeps it.
- **The follow-up gives an easy way out** ("If you no longer need this, just let us know"). This keeps it a service message and avoids a push that would read as marketing.

A native speaker of each language still reads them before go-live (deferred list, Phase 9).

## Decisions and why

| Decision                                                   | Reason                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Language codes `en`, `hi`, `kn`, `ta`, `te`                | All on Meta's supported list. Templates in different languages share one name, and each counts toward the template limit.                                                                                                                                                                                      |
| All four templates are **Utility**                         | Meta's rule for Utility: no promotional or persuasive content, and the message must be specific to the customer's own request. Each template is about the customer's own enquiry or booking. Words like "free", "offer" and "discount" are left out, because persuasive wording moves a template to Marketing. |
| `enquiry_whatsapp_reply` fits "Continue a conversation"    | Meta's Utility use case for a conversation that began on another channel, sent only when the user asked to move it to WhatsApp. The customer chose WhatsApp on the website form, and the template is sent only to contacts with that consent (§3.5).                                                           |
| Meta may still re-categorise a template                    | Since 9 Apr 2025, Meta moves a template to Marketing on its own if the content reads as marketing. The CRM stores and shows the category Meta returns. A Marketing send costs ₹0.8631 instead of ₹0.115 (§19).                                                                                                 |
| The new text is submitted fresh on the production account  | Meta can't change the category of an approved template by an edit. The 29 Nov submissions on the test account stay as they are. The production account gets this text as Utility in Phase 9.                                                                                                                   |
| Named variables (`{{customer_name}}`), not `{{1}}`         | Meta supports both. Named variables can't be sent in the wrong order, and reviewers can read them. Every variable has a sample value, which Meta requires.                                                                                                                                                     |
| No template starts or ends with a variable                 | Meta rejects templates that do.                                                                                                                                                                                                                                                                                |
| STOP goes in the footer                                    | Footers are limited to 60 characters. It keeps the opt-out on every template without lengthening the body. STOP matches the opt-out keywords in §11.2.                                                                                                                                                         |
| `enquiry_whatsapp_reply` says it is an automated assistant | This is the AI disclosure in §3.3.                                                                                                                                                                                                                                                                             |
| No buttons or media                                        | Plain text is approved fastest and needs no media hosting. Buttons can be added later in a new template version.                                                                                                                                                                                               |

## Variables

| Variable        | Value sent                                                                                                           | Sample                 |
| --------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `customer_name` | First word of the name, line breaks and repeated spaces removed (Meta rejects parameters with them)                  | Priya                  |
| `service`       | English only. One service: its name, for example "a mobile app". Several services, or "Not sure yet": "your project" | a mobile app           |
| `call_time`     | Day, date and time in IST                                                                                            | Tue 1 Dec, 4:30 PM IST |
| `staff_name`    | The staff member's first name                                                                                        | Arun                   |

---

## 1. `enquiry_whatsapp_reply`: first reply to a website enquiry where the customer chose WhatsApp

Sent automatically when the form arrives (§11.1 step 6), only to contacts with a `whatsapp` consent.

**en** (`customer_name`, `service`)

> Hi {{customer_name}}, thank you for your enquiry about {{service}} on our website.
>
> You asked us to reply on WhatsApp, so we'll continue here. I'm the Aeterna Tech Labs automated assistant, and our team is here too.
>
> Ask me anything about your project.

**hi** (`customer_name`)

> नमस्ते {{customer_name}}, हमारी वेबसाइट पर आपकी पूछताछ के लिए धन्यवाद।
>
> आपने WhatsApp पर जवाब मांगा था, इसलिए हम यहीं बात करेंगे। मैं Aeterna Tech Labs का ऑटोमेटेड असिस्टेंट हूं, और हमारी टीम भी यहां है।
>
> अपने प्रोजेक्ट के बारे में जो भी पूछना हो, यहां पूछें।

**kn** (`customer_name`)

> ನಮಸ್ಕಾರ {{customer_name}}, ನಮ್ಮ ವೆಬ್‌ಸೈಟ್‌ನಲ್ಲಿ ನೀವು ಕಳುಹಿಸಿದ ಎನ್‌ಕ್ವೈರಿಗೆ ಧನ್ಯವಾದಗಳು.
>
> ನೀವು WhatsApp ನಲ್ಲಿ ಉತ್ತರ ಕೇಳಿದ್ದರಿಂದ, ಇಲ್ಲೇ ಮಾತನಾಡೋಣ. ನಾನು Aeterna Tech Labs ನ ಆಟೋಮೇಟೆಡ್ ಅಸಿಸ್ಟೆಂಟ್, ನಮ್ಮ ಟೀಮ್ ಕೂಡ ಇಲ್ಲೇ ಇದೆ.
>
> ನಿಮ್ಮ ಪ್ರಾಜೆಕ್ಟ್ ಬಗ್ಗೆ ಏನೇ ಪ್ರಶ್ನೆ ಇದ್ದರೂ ಇಲ್ಲೇ ಕೇಳಿ.

**ta** (`customer_name`)

> வணக்கம் {{customer_name}}, எங்கள் வெப்சைட்டில் நீங்கள் அனுப்பிய என்கொயரிக்கு நன்றி.
>
> நீங்கள் WhatsApp-இல் பதில் கேட்டதால், இங்கேயே பேசலாம். நான் Aeterna Tech Labs-இன் ஆட்டோமேட்டட் அசிஸ்டன்ட், எங்கள் டீமும் இங்கே இருக்கிறார்கள்.
>
> உங்கள் ப்ராஜெக்ட் பற்றி எந்தக் கேள்வி இருந்தாலும் இங்கேயே கேளுங்கள்.

**te** (`customer_name`)

> నమస్కారం {{customer_name}}, మా వెబ్‌సైట్‌లో మీరు పంపిన ఎంక్వైరీకి ధన్యవాదాలు.
>
> మీరు WhatsApp లో రిప్లై కావాలని అడిగారు, అందుకే ఇక్కడే మాట్లాడుకుందాం. నేను Aeterna Tech Labs ఆటోమేటెడ్ అసిస్టెంట్‌ని, మా టీమ్ కూడా ఇక్కడే ఉంది.
>
> మీ ప్రాజెక్ట్ గురించి ఏ ప్రశ్న ఉన్నా ఇక్కడే అడగండి.

## 2. `enquiry_follow_up`: the one follow-up after the 24-hour window has closed

Sent once, 24 hours after the first reply if the customer hasn't answered, and never again (§11.1 step 6).

**en** (`customer_name`, `service`)

> Hi {{customer_name}}, we're following up on your enquiry about {{service}}.
>
> Before we send a written scope and quote, our team needs a short call with you to understand what you need.
>
> Reply here with a day and time that suits you. If you no longer need this, just let us know.

**hi** (`customer_name`)

> नमस्ते {{customer_name}}, यह मैसेज आपकी पूछताछ के बारे में है।
>
> लिखित स्कोप और कोटेशन भेजने से पहले, हमारी टीम आपकी ज़रूरत समझने के लिए आपसे एक छोटी कॉल करना चाहती है।
>
> आपके लिए कौन-सा दिन और समय ठीक रहेगा, यहां बताएं। अगर अब इसकी ज़रूरत नहीं है, तो वह भी बता दें।

**kn** (`customer_name`)

> ನಮಸ್ಕಾರ {{customer_name}}, ಈ ಮೆಸೇಜ್ ನಿಮ್ಮ ಎನ್‌ಕ್ವೈರಿ ಬಗ್ಗೆ.
>
> ಸ್ಕೋಪ್ ಮತ್ತು ಕೊಟೇಶನ್ ಕಳುಹಿಸುವ ಮೊದಲು, ನಿಮಗೆ ಏನು ಬೇಕು ಎಂದು ಅರ್ಥಮಾಡಿಕೊಳ್ಳಲು ನಮ್ಮ ಟೀಮ್ ನಿಮ್ಮ ಜೊತೆ ಒಂದು ಚಿಕ್ಕ ಕಾಲ್ ಮಾಡಬೇಕು.
>
> ನಿಮಗೆ ಯಾವ ದಿನ, ಯಾವ ಸಮಯ ಸರಿಹೋಗುತ್ತದೆ ಎಂದು ಇಲ್ಲಿ ತಿಳಿಸಿ. ಈಗ ಇದರ ಅಗತ್ಯ ಇಲ್ಲದಿದ್ದರೆ, ಅದನ್ನೂ ತಿಳಿಸಿ.

**ta** (`customer_name`)

> வணக்கம் {{customer_name}}, இது உங்கள் என்கொயரி பற்றிய மெசேஜ்.
>
> ஸ்கோப் மற்றும் கொட்டேஷன் அனுப்புவதற்கு முன், உங்களுக்கு என்ன தேவை என்பதைப் புரிந்துகொள்ள எங்கள் டீம் உங்களுடன் ஒரு சிறிய கால் பேச வேண்டும்.
>
> உங்களுக்கு எந்த நாள், எந்த நேரம் வசதி என்று இங்கே சொல்லுங்கள். இப்போது இது தேவையில்லை என்றால், அதையும் சொல்லுங்கள்.

**te** (`customer_name`)

> నమస్కారం {{customer_name}}, ఈ మెసేజ్ మీ ఎంక్వైరీ గురించి.
>
> స్కోప్, కొటేషన్ పంపే ముందు, మీకు ఏం కావాలో అర్థం చేసుకోవడానికి మా టీమ్ మీతో ఒక చిన్న కాల్ మాట్లాడాలి.
>
> మీకు ఏ రోజు, ఏ టైమ్ వీలవుతుందో ఇక్కడ చెప్పండి. ఇప్పుడు ఇది అవసరం లేకపోతే, అది కూడా చెప్పండి.

## 3. `discovery_call_confirmed`: discovery call booked

Booking creates an Outlook event with a Teams link and invites the customer by email (§11.6, Phase 8). Until then the team sends this template by hand from the inbox.

Variables in every language: `customer_name`, `call_time`, `staff_name`.

**en**

> Hi {{customer_name}}, your call with Aeterna Tech Labs is confirmed.
>
> _When:_ {{call_time}}
> _With:_ {{staff_name}}
>
> The Microsoft Teams link is in the calendar invite sent to your email. Reply here if you need to change the time.

**hi**

> नमस्ते {{customer_name}}, Aeterna Tech Labs के साथ आपकी कॉल कन्फ़र्म हो गई है।
>
> _समय:_ {{call_time}}
> _किसके साथ:_ {{staff_name}}
>
> Microsoft Teams का लिंक आपके ईमेल पर भेजे गए कैलेंडर इनवाइट में है। समय बदलना हो तो यहां रिप्लाई करें।

**kn**

> ನಮಸ್ಕಾರ {{customer_name}}, Aeterna Tech Labs ಜೊತೆ ನಿಮ್ಮ ಕಾಲ್ ಕನ್ಫರ್ಮ್ ಆಗಿದೆ.
>
> _ಸಮಯ:_ {{call_time}}
> _ಯಾರ ಜೊತೆ:_ {{staff_name}}
>
> Microsoft Teams ಲಿಂಕ್ ನಿಮ್ಮ ಇಮೇಲ್‌ಗೆ ಕಳುಹಿಸಿರುವ ಕ್ಯಾಲೆಂಡರ್ ಇನ್ವೈಟ್‌ನಲ್ಲಿದೆ. ಸಮಯ ಬದಲಾಯಿಸಬೇಕಿದ್ದರೆ ಇಲ್ಲಿ ರಿಪ್ಲೈ ಮಾಡಿ.

**ta**

> வணக்கம் {{customer_name}}, Aeterna Tech Labs உடன் உங்கள் கால் கன்ஃபர்ம் ஆகிவிட்டது.
>
> _நேரம்:_ {{call_time}}
> _யாருடன்:_ {{staff_name}}
>
> Microsoft Teams லிங்க் உங்கள் இமெயிலுக்கு அனுப்பிய காலண்டர் இன்வைட்டில் உள்ளது. நேரத்தை மாற்ற வேண்டுமென்றால் இங்கே ரிப்ளை செய்யுங்கள்.

**te**

> నమస్కారం {{customer_name}}, Aeterna Tech Labs తో మీ కాల్ కన్ఫర్మ్ అయింది.
>
> _టైమ్:_ {{call_time}}
> _ఎవరితో:_ {{staff_name}}
>
> Microsoft Teams లింక్ మీ ఈమెయిల్‌కు పంపిన క్యాలెండర్ ఇన్వైట్‌లో ఉంది. టైమ్ మార్చాలంటే ఇక్కడ రిప్లై చేయండి.

## 4. `discovery_call_reminder`: reminder before the call

Variables in every language: `customer_name`, `call_time`.

**en**

> Hi {{customer_name}}, a reminder about your call with Aeterna Tech Labs.
>
> _When:_ {{call_time}}
>
> The Microsoft Teams link is in the calendar invite sent to your email. Reply here if you can't make it.

**hi**

> नमस्ते {{customer_name}}, Aeterna Tech Labs के साथ आपकी कॉल का रिमाइंडर।
>
> _समय:_ {{call_time}}
>
> Microsoft Teams का लिंक आपके ईमेल पर भेजे गए कैलेंडर इनवाइट में है। अगर आप नहीं जुड़ पाएंगे, तो यहां रिप्लाई करें।

**kn**

> ನಮಸ್ಕಾರ {{customer_name}}, Aeterna Tech Labs ಜೊತೆ ನಿಮ್ಮ ಕಾಲ್ ಬಗ್ಗೆ ಒಂದು ರಿಮೈಂಡರ್.
>
> _ಸಮಯ:_ {{call_time}}
>
> Microsoft Teams ಲಿಂಕ್ ನಿಮ್ಮ ಇಮೇಲ್‌ಗೆ ಕಳುಹಿಸಿರುವ ಕ್ಯಾಲೆಂಡರ್ ಇನ್ವೈಟ್‌ನಲ್ಲಿದೆ. ಜಾಯಿನ್ ಆಗಲು ಆಗದಿದ್ದರೆ ಇಲ್ಲಿ ರಿಪ್ಲೈ ಮಾಡಿ.

**ta**

> வணக்கம் {{customer_name}}, Aeterna Tech Labs உடன் உங்கள் கால் பற்றிய ரிமைண்டர்.
>
> _நேரம்:_ {{call_time}}
>
> Microsoft Teams லிங்க் உங்கள் இமெயிலுக்கு அனுப்பிய காலண்டர் இன்வைட்டில் உள்ளது. கலந்துகொள்ள முடியவில்லை என்றால் இங்கே ரிப்ளை செய்யுங்கள்.

**te**

> నమస్కారం {{customer_name}}, Aeterna Tech Labs తో మీ కాల్ గురించి రిమైండర్.
>
> _టైమ్:_ {{call_time}}
>
> Microsoft Teams లింక్ మీ ఈమెయిల్‌కు పంపిన క్యాలెండర్ ఇన్వైట్‌లో ఉంది. జాయిన్ అవ్వలేకపోతే ఇక్కడ రిప్లై చేయండి.

In the template text sent to Meta, the labels ("When:", "समय:" and so on) are bold (`*When:*`), which WhatsApp shows as bold. They appear in italics above only because this is Markdown.

## Footer (all templates)

| Language | Footer                                    |
| -------- | ----------------------------------------- |
| en       | Reply STOP to stop messages               |
| hi       | मैसेज नहीं चाहिए तो STOP लिखकर भेजें            |
| kn       | ಮೆಸೇಜ್ ಬೇಡವೆಂದರೆ STOP ಎಂದು ರಿಪ್ಲೈ ಮಾಡಿ           |
| ta       | மெசேஜ் வேண்டாம் என்றால் STOP என ரிப்ளை செய்யுங்கள் |
| te       | మెసేజ్‌లు వద్దంటే STOP అని రిప్లై చేయండి             |

---

**Translations:** the Hindi, Kannada, Tamil and Telugu text has not yet been read by a native speaker. Meta does not translate templates; correct a template by editing it and resubmitting.

## Sources

- Template fundamentals (categories, languages, named parameters): https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview
- Template categorisation (Utility criteria, "Continue a conversation on WhatsApp", automatic re-categorisation): https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization
- Template management (editing limits, no category change on an approved template): https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-management
- Template review (rejection reasons, samples): https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review
- Supported languages: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/supported-languages
- Bengaluru mother tongues, Census 2011 Table C-16: https://censusindia.gov.in/nada/index.php/catalog/10255
- Simple Hindi in translation, Department of Official Language O.M. 13017/1/88-OL(C), 27 Apr 1988: https://rajbhasha.gov.in/sites/default/files/13017-27apr88eng.pdf
