// Nomi - Calendar Invite Generator (AI-Powered)
// Main popup logic

(function() {
    'use strict';
    
    const DEBUG = false;
    
    const textInput = document.getElementById('textInput');
    const createButton = document.getElementById('createButton');
    const statusDiv = document.getElementById('status');
    
    // Show user-friendly error message based on error type
    function getUserFriendlyError(error) {
        // Network/Connection errors
        if (error.message.includes('Failed to fetch') || 
            error.message.includes('network') ||
            error.message.includes('NetworkError') ||
            error.name === 'TypeError' && error.message.includes('fetch')) {
            return "Nomi couldn't connect. Please check your internet connection.";
        }
        
        // API Key errors (401, 403)
        if (error.message.includes('401') || error.message.includes('403') ||
            error.message.includes('Invalid API key') ||
            error.message.includes('authentication')) {
            return "Your OpenAI key seems invalid. Please update it.";
        }
        
        // Rate limit errors (429)
        if (error.message.includes('429') || 
            error.message.includes('rate limit') ||
            error.message.includes('quota')) {
            return "Nomi reached the request limit. Try again later.";
        }
        
        // General API errors
        if (error.message.includes('OpenAI API') || 
            error.message.includes('API error')) {
            return "Something went wrong with the AI service. Please try again.";
        }
        
        // Initialization errors
        if (error.message.includes('Failed to load API key') ||
            error.message.includes('Message API not available')) {
            return "Failed to initialize extension. Please restart Safari.";
        }
        
        if (error.message.includes('Calendar date or time is invalid')) {
            return 'The event date or time is invalid. Try entering a specific date and time.';
        }

        // Calendar errors
        if (error.message.includes('Calendar') || 
            error.message.includes('ICS')) {
            return "Couldn't open Calendar. Please try again.";
        }
        
        // General fallback
        return "Something went wrong. Please try again.";
    }
    
    // Show status message with optional icon
    function showStatus(message, type = 'success', icon = null) {
        statusDiv.innerHTML = icon ? `${icon} ${message}` : message;
        statusDiv.className = `status-message ${type} show`;
        
        if (type === 'success') {
            setTimeout(() => {
                statusDiv.classList.remove('show');
            }, icon ? 2500 : 1000);
        }
    }
    
    // Show user-friendly error
    function showError(error) {
        const friendlyMessage = getUserFriendlyError(error);
        showStatus(friendlyMessage, 'error');
    }
    
    // Apply fallback defaults for missing event fields based on activity detection
    function applyEventDefaults(eventData, inputText) {
        const today = new Date();
        const todayStr = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
        const lowerText = (inputText || '').toLowerCase();
        const lowerTitle = (eventData.title || '').toLowerCase();
        const combinedText = `${lowerText} ${lowerTitle}`;
        
        // Default to today if no date
        if (!eventData.date) {
            eventData.date = todayStr;
        }
        
        // Detect activity-based time defaults if no start_time
        if (!eventData.start_time) {
            if (combinedText.includes('lunch')) {
                eventData.start_time = '12:00';
            } else if (combinedText.includes('dinner')) {
                eventData.start_time = '19:00';
            } else if (combinedText.includes('breakfast')) {
                eventData.start_time = '09:00';
            } else if (combinedText.includes('meeting') || combinedText.includes('study') || 
                       combinedText.includes('session') || combinedText.includes('group')) {
                eventData.start_time = '15:00';
            } else if (combinedText.includes('game') || combinedText.includes('party') || 
                       combinedText.includes('night')) {
                eventData.start_time = '20:00';
            } else {
                // Default to noon if no activity detected
                eventData.start_time = '12:00';
            }
        }
        
        if (!eventData.end_time || eventData.end_time === eventData.start_time) {
            if (typeof eventData.start_time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(eventData.start_time)) {
                throw new Error('Calendar date or time is invalid');
            }
            const [hours, minutes] = eventData.start_time.split(':').map(Number);
            eventData.end_time = `${String((hours + 1) % 24).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
        }

        // Ensure optional fields exist
        if (!eventData.description) {
            eventData.description = '';
        }
        if (!eventData.location) {
            eventData.location = '';
        }
        
        return eventData;
    }
    
    // Extract event details from text using OpenAI API
    async function extractEventFromText(inputText) {
        const today = new Date();
        const todayStr = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
        const dayOfWeek = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][today.getDay()];
        
        const prompt = `Extract event information from the following text. Return ONLY valid JSON or the word "none" if no event is detected.

Required JSON format:
{
  "title": "Event title",
  "description": "Event description or original text",
  "date": "YYYY-MM-DD",
  "start_time": "HH:MM",
  "end_time": "HH:MM",
  "location": "..." (optional)
}

Rules:
1. DATE:
   - If no date specified, use today: ${todayStr} (${dayOfWeek})
   - "this [weekday]" = next occurrence of that day this week (if today is ${dayOfWeek}, "this Wednesday" = tomorrow if Wednesday is next)
   - "next [weekday]" = exactly 7 days after the next occurrence
   - Examples: Today is ${dayOfWeek}. "this Wednesday" on ${dayOfWeek} = next Wednesday. "next Wednesday" = Wednesday in 1+ weeks.

2. TIME:
   - "tonight" = 20:00 (8 PM)
   - "morning" = 09:00
   - "afternoon" = 15:00
   - "evening" = 19:00
   - If no time specified, default = 12:00 (noon)
   - Use 24-hour format (HH:MM)

3. LOCATION:
   - Extract location from phrases like "at [place]", "in [place]", "Room [number]"
   - Examples: "Meeting in Room 205" → location: "Room 205"
   - If no location, use empty string ""

4. TITLE:
   - Extract the event name/title, removing date/time/location references

5. SAFETY:
   - If the text contains NO event, return exactly: "none"
   - Examples of "none": casual greetings, questions without events, general conversation

Today is ${dayOfWeek}, ${todayStr}.

Text to analyze:
${inputText}`;

        let data = null; // Declare outside try block for error handling
        
        try {
            const response = await browser.runtime.sendMessage({ name: "parseEvent", prompt });
            if (!response?.success) {
                throw new Error(response?.error || 'Failed to fetch');
            }
            data = { choices: [{ message: { content: response.content } }] };
            let content = data.choices[0]?.message?.content?.trim();

            if (!content) {
                throw new Error('No response from OpenAI API');
            }

            // Check if response is "none" (no event detected)
            if (content.toLowerCase() === 'none' || content.toLowerCase() === '"none"') {
                return null;
            }

            // Try to extract JSON from response (in case it's wrapped in markdown)
            let jsonText = content;
            const jsonMatch = content.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
                jsonText = jsonMatch[0];
            }

            const eventData = JSON.parse(jsonText);

            // If no title, we can't create a meaningful event
            if (typeof eventData?.title !== 'string' || eventData.title.trim() === '') {
                return null;
            }

            // Apply fallback defaults for missing fields
            const normalizedEvent = applyEventDefaults(eventData, inputText);

            // Final validation: ensure we have at least title, date, and start_time
            if (!normalizedEvent.title || !normalizedEvent.date || !normalizedEvent.start_time) {
                return null;
            }

            return normalizedEvent;

        } catch (error) {
            if (error instanceof SyntaxError) {
                // If JSON parsing fails, check if content contains "none"
                try {
                    const content = data?.choices?.[0]?.message?.content?.trim() || '';
                    if (content.toLowerCase().includes('none')) {
                        return null;
                    }
                } catch {
                    // If we can't access data, just proceed with error
                }
                throw new Error('Failed to parse AI response');
            }
            // Re-throw network and API errors as-is
            if (error.message.includes('Failed to fetch') ||
                error.message.includes('Invalid API key') ||
                error.message.includes('Rate limit') ||
                error.message.includes('OpenAI API error')) {
                throw error;
            }
            // Wrap other errors
            throw new Error('Something went wrong');
        }
    }
    
    // Generate .ics file content from event data
    function generateICS(eventData) {
        const { title, description, date, start_time, end_time, location } = eventData;
        
        const datePattern = /^\d{4}-\d{2}-\d{2}$/;
        const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
        if (!datePattern.test(date) || !timePattern.test(start_time) || !timePattern.test(end_time)) {
            throw new Error('Calendar date or time is invalid');
        }

        const [year, month, day] = date.split('-').map(Number);
        function localTime(value) {
            const [hours, minutes] = value.split(':').map(Number);
            const result = new Date(0);
            result.setFullYear(year, month - 1, day);
            result.setHours(hours, minutes, 0, 0);
            if (result.getFullYear() !== year || result.getMonth() + 1 !== month ||
                result.getDate() !== day || result.getHours() !== hours || result.getMinutes() !== minutes) {
                throw new Error('Calendar date or time is invalid');
            }
            return result;
        }
        const eventStart = localTime(start_time);
        const eventEnd = localTime(end_time);
        if (eventEnd <= eventStart) eventEnd.setDate(eventEnd.getDate() + 1);
        
        // Format dates for ICS using "floating" time (no timezone)
        function formatICSDate(date) {
            const year = date.getFullYear();
            const month = String(date.getMonth() + 1).padStart(2, '0');
            const day = String(date.getDate()).padStart(2, '0');
            const hours = String(date.getHours()).padStart(2, '0');
            const minutes = String(date.getMinutes()).padStart(2, '0');
            const seconds = String(date.getSeconds()).padStart(2, '0');
            return `${year}${month}${day}T${hours}${minutes}${seconds}`;
        }
        
        const dtstart = formatICSDate(eventStart);
        const dtend = formatICSDate(eventEnd);
        const dtstamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
        
        // Generate unique ID
        const uid = `${crypto.randomUUID()}@nomi.app`;
        
        // Escape special characters for ICS format
        function escapeICSField(text) {
            if (!text) return '';
            return String(text)
                .replace(/\\/g, '\\\\')
                .replace(/;/g, '\\;')
                .replace(/,/g, '\\,')
                .replace(/\r\n|\r|\n/g, '\\n');
        }
        
        const escapedTitle = escapeICSField(title);
        const escapedDescription = escapeICSField(description || '');
        const escapedLocation = escapeICSField(location || '');
        
        function foldICSLine(line) {
            const encoder = new TextEncoder();
            let folded = '';
            let bytes = 0;
            for (const character of line) {
                const width = encoder.encode(character).length;
                if (bytes + width > 75) {
                    folded += '\r\n ';
                    bytes = 1;
                }
                folded += character;
                bytes += width;
            }
            return folded;
        }

        // Build ICS content
        const icsContent = [
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'PRODID:-//Nomi//Calendar Generator//EN',
            'CALSCALE:GREGORIAN',
            'METHOD:PUBLISH',
            'BEGIN:VEVENT',
            `UID:${uid}`,
            `DTSTAMP:${dtstamp}`,
            `DTSTART:${dtstart}`,
            `DTEND:${dtend}`,
            `SUMMARY:${escapedTitle}`,
            description ? `DESCRIPTION:${escapedDescription}` : '',
            escapedLocation ? `LOCATION:${escapedLocation}` : '',
            'STATUS:CONFIRMED',
            'SEQUENCE:0',
            'END:VEVENT',
            'END:VCALENDAR'
        ].filter(line => line !== '').map(foldICSLine).join('\r\n') + '\r\n';
        
        return icsContent;
    }
    
    // Send ICS content to Swift handler to save and open in Calendar.app
    async function saveAndOpenICS(icsContent) {
        try {
            // Send message to Swift handler via browser.runtime.sendMessage
            // The Swift handler will save the ICS file and open it in Calendar.app
            if (typeof browser !== 'undefined' && browser.runtime && browser.runtime.sendMessage) {
                const response = await browser.runtime.sendMessage({
                    name: "saveICS",
                    ics: icsContent
                });
                
                if (response && response.success) {
                    return true;
                } else {
                    throw new Error(response?.error || 'Failed to save ICS file');
                }
            } else {
                throw new Error('Message API not available');
            }
        } catch (error) {
            if (DEBUG) console.error('Error sending ICS to handler:', error);
            if (error.message.includes('Calendar') || error.message.includes('ICS')) {
                throw error;
            }
            throw new Error('Calendar error: Failed to open Calendar.app');
        }
    }
    
    // Main handler - uses OpenAI API to extract event details
    async function createInvite() {
        const text = textInput.value.trim();
        
        if (!text) {
            showStatus('Please enter some text', 'error');
            textInput.focus();
            return;
        }
        
        createButton.disabled = true;
        showStatus('Extracting event details...', 'success');
        
        try {
            // Extract event details using OpenAI API
            const eventData = await extractEventFromText(text);
            
            // Check if no event was detected
            if (!eventData) {
                showStatus('Could not detect event details. Please include date, time, and title.', 'error');
                createButton.disabled = false;
                return;
            }
            
            // Generate ICS file
            const icsContent = generateICS(eventData);
            
            // Send to Swift handler to save and open in Calendar.app
            await saveAndOpenICS(icsContent);
            
            // Show success notification with checkmark
            showStatus('Invite created', 'success', '✓');
            
            // Close popup after a short delay
            setTimeout(() => {
                if (typeof browser !== 'undefined' && browser.runtime) {
                    window.close();
                }
            }, 800);
            
        } catch (error) {
            if (DEBUG) console.error('Error creating invite:', error);
            showError(error);
            createButton.disabled = false;
        }
    }
    
    // Auto-expanding textarea
    function autoExpand(textarea) {
        textarea.style.height = 'auto';
        textarea.style.height = Math.min(textarea.scrollHeight, 200) + 'px';
    }
    
    textInput.addEventListener('input', () => {
        autoExpand(textInput);
    });
    
    // Event listeners
    createButton.addEventListener('click', createInvite);
    
    textInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            // Allow Shift+Enter for new lines
            if (e.shiftKey) {
                setTimeout(() => autoExpand(textInput), 0);
                return; // Let default behavior create a newline
            }
            
            // Prevent default to avoid adding newline, then trigger create
            e.preventDefault();
            createInvite();
        }
    });
    
    textInput.focus();
    autoExpand(textInput);
    
})();
