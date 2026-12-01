//
//  SafariWebExtensionHandler.swift
//  Nomi Extension
//
//  Handles native message passing and saves ICS files to open in Calendar.app
//

import SafariServices
import os.log
import Foundation
import AppKit

class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    
    private let log = OSLog(subsystem: "com.nomi.extension", category: "SafariWebExtensionHandler")
    
    // Load API key from environment variable or UserDefaults
    // Set OPENAI_API_KEY environment variable in Xcode scheme, or use UserDefaults
    private var OPENAI_API_KEY: String {
        // Try environment variable first (for development)
        if let envKey = ProcessInfo.processInfo.environment["OPENAI_API_KEY"], !envKey.isEmpty {
            return envKey
        }
        // Fall back to UserDefaults (for production/user configuration)
        if let userKey = UserDefaults.standard.string(forKey: "OPENAI_API_KEY"), !userKey.isEmpty {
            return userKey
        }
        // Return empty string if not configured
        os_log("Warning: OPENAI_API_KEY not configured", log: log, type: .error)
        return ""
    }

    func beginRequest(with context: NSExtensionContext) {
        let request = context.inputItems.first as? NSExtensionItem

        let profile: UUID?
        if #available(iOS 17.0, macOS 14.0, *) {
            profile = request?.userInfo?[SFExtensionProfileKey] as? UUID
        } else {
            profile = request?.userInfo?["profile"] as? UUID
        }

        let message: Any?
        if #available(iOS 15.0, macOS 11.0, *) {
            message = request?.userInfo?[SFExtensionMessageKey]
        } else {
            message = request?.userInfo?["message"]
        }

        // Log message type without sensitive data
        var messageType = "unknown"
        if let messageDict = message as? [String: Any],
           let name = messageDict["name"] as? String {
            messageType = name
        }
        os_log("Received message type: %{public}@, profile: %{public}@", 
               log: log, 
               type: .info, 
               messageType, 
               profile?.uuidString ?? "none")
        
        // Parse the message
        var responseData: [String: Any] = [:]
        
        if let messageDict = message as? [String: Any] {
            if messageDict["name"] as? String == "parseEvent" {
                guard let prompt = messageDict["prompt"] as? String, !prompt.isEmpty,
                      prompt.utf8.count <= 24_000 else {
                    complete(context, with: ["success": false, "error": "OpenAI API error: event input is too large or empty."])
                    return
                }
                parseEvent(prompt, in: context)
                return
            }
            // Handle "saveICS" message
            else if let messageName = messageDict["name"] as? String,
               messageName == "saveICS",
               let icsContent = messageDict["ics"] as? String {
                
                // Save ICS file and open in Calendar.app
                let success = saveAndOpenICS(icsContent: icsContent)
                
                responseData = [
                    "success": success,
                    "message": success ? "Event opened in Calendar.app" : "Failed to save or open ICS file"
                ]
            }
            // Legacy: Handle "text" message for NSDataDetector parsing
            else if let text = messageDict["text"] as? String {
                let parsedData = parseTextWithNSDataDetector(text)
                responseData = [
                    "success": true,
                    "data": parsedData
                ]
            } else {
                responseData = [
                    "success": false,
                    "error": "Invalid message format. Expected: { name: 'saveICS', ics: string } or { text: string }"
                ]
            }
        } else {
            responseData = [
                "success": false,
                "error": "Invalid message format"
            ]
        }
        
        complete(context, with: responseData)
    }

    private func parseEvent(_ prompt: String, in context: NSExtensionContext) {
        let key = OPENAI_API_KEY
        guard !key.isEmpty else {
            complete(context, with: ["success": false, "error": "Invalid API key: configure OPENAI_API_KEY in the native extension."])
            return
        }

        let messages = [
            ["role": "system", "content": "Extract a calendar event. Return only valid JSON or the exact word none."],
            ["role": "user", "content": prompt]
        ]
        let body: [String: Any] = [
            "model": "gpt-3.5-turbo",
            "messages": messages,
            "temperature": 0.2,
            "max_tokens": 350
        ]
        guard let payload = try? JSONSerialization.data(withJSONObject: body),
              let endpoint = URL(string: "https://api.openai.com/v1/chat/completions") else {
            complete(context, with: ["success": false, "error": "OpenAI API error: could not prepare request."])
            return
        }

        var request = URLRequest(url: endpoint, timeoutInterval: 20)
        request.httpMethod = "POST"
        request.httpBody = payload
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
        URLSession.shared.dataTask(with: request) { data, response, error in
            guard error == nil, let status = (response as? HTTPURLResponse)?.statusCode else {
                self.complete(context, with: ["success": false, "error": "Failed to fetch"])
                return
            }
            guard (200...299).contains(status) else {
                let message: String
                switch status {
                case 401, 403: message = "Invalid API key (\(status))"
                case 429: message = "Rate limit (429)"
                default: message = "OpenAI API error: \(status)"
                }
                self.complete(context, with: ["success": false, "error": message])
                return
            }
            guard let data, let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let choices = object["choices"] as? [[String: Any]],
                  let message = choices.first?["message"] as? [String: Any],
                  let content = message["content"] as? String, !content.isEmpty else {
                self.complete(context, with: ["success": false, "error": "OpenAI API error: missing event response."])
                return
            }
            self.complete(context, with: ["success": true, "content": content])
        }.resume()
    }

    private func complete(_ context: NSExtensionContext, with responseData: [String: Any]) {
        let response = NSExtensionItem()
        if #available(iOS 15.0, macOS 11.0, *) {
            response.userInfo = [SFExtensionMessageKey: responseData]
        } else {
            response.userInfo = ["message": responseData]
        }
        
        context.completeRequest(returningItems: [response], completionHandler: nil)
    }
    
    // Save ICS content to temporary file and open in Calendar.app
    // Note: If Calendar.app doesn't open automatically, grant file access permission in:
    // System Settings → Privacy & Security → Files and Folders → [Your App]
    private func saveAndOpenICS(icsContent: String) -> Bool {
        do {
            // Generate unique filename using timestamp
            let timestamp = Int(Date().timeIntervalSince1970)
            let filename = "event_\(timestamp).ics"
            
            // Create temporary file URL
            let tempURL = FileManager.default.temporaryDirectory.appendingPathComponent(filename)
            
            // Write ICS content to temporary file
            try icsContent.write(to: tempURL, atomically: true, encoding: .utf8)
            
            os_log("Saved ICS file to: %{public}@", log: log, type: .info, tempURL.path)
            
            // Open the file in Calendar.app
            let success = NSWorkspace.shared.open(tempURL)
            
            if success {
                os_log("Successfully opened ICS file in Calendar.app", log: log, type: .info)
            } else {
                os_log("Failed to open ICS file in Calendar.app", log: log, type: .error)
            }
            
            return success
            
        } catch {
            os_log("Error saving ICS file: %{public}@", log: log, type: .error, error.localizedDescription)
            return false
        }
    }
    
    // Parse text using NSDataDetector for date/time extraction (legacy support)
    private func parseTextWithNSDataDetector(_ text: String) -> [String: Any] {
        let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.date.rawValue)
        
        var eventDate: Date?
        var eventTime: DateComponents?
        var title = text
        
        if let detector = detector {
            let matches = detector.matches(in: text, options: [], range: NSRange(location: 0, length: text.utf16.count))
            
            if let firstMatch = matches.first {
                eventDate = firstMatch.date
                
                // Extract components from date if available
                if let date = firstMatch.date {
                    let calendar = Calendar.current
                    eventTime = calendar.dateComponents([.hour, .minute, .year, .month, .day], from: date)
                }
                
                // Remove the matched date/time text from title
                if let range = Range(firstMatch.range, in: text) {
                    title = text.replacingCharacters(in: range, with: "")
                    title = title.trimmingCharacters(in: .whitespacesAndNewlines)
                        .replacingOccurrences(of: "  ", with: " ")
                }
            }
        }
        
        // If no date found, use today
        let startDate = eventDate ?? Date()
        
        // Extract date components
        let calendar = Calendar.current
        let dateComponents = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: startDate)
        
        let year = dateComponents.year ?? calendar.component(.year, from: Date())
        let month = String(format: "%02d", dateComponents.month ?? calendar.component(.month, from: Date()))
        let day = String(format: "%02d", dateComponents.day ?? calendar.component(.day, from: Date()))
        let hour = dateComponents.hour ?? 9
        let minute = dateComponents.minute ?? 0
        
        let dateString = "\(year)-\(month)-\(day)"
        let timeString = String(format: "%02d:%02d", hour, minute)
        
        // Clean up title
        title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        if title.isEmpty {
            title = "New Event"
        }
        
        // Remove common date/time words from title
        let wordsToRemove = ["on", "at", "tomorrow", "today", "next", "this", "the"]
        let titleWords = title.split(separator: " ")
        let cleanedTitle = titleWords.filter { word in
            !wordsToRemove.contains(word.lowercased())
        }.joined(separator: " ")
        
        title = cleanedTitle.isEmpty ? "New Event" : cleanedTitle
        
        os_log("Parsed text - Title: %{public}@, Date: %{public}@, Time: %{public}@", 
               log: log, 
               type: .info, 
               title, 
               dateString, 
               timeString)
        
        return [
            "title": title,
            "date": dateString,
            "time": timeString
        ]
    }
}
