# MM-16 part 3: messages read out, states in words, capture errors

Taken on 29 November 2026 on a scratch database holding demo rows only, which was dropped afterwards. The dev server ran with no AI keys set. The phone is an iPhone 13 (390px wide) and the desktop is 1280px wide.

| Shot | What changed |
| --- | --- |
| phone-cash-variance.png, desktop-cash-variance.png | The variance says "Short: less cash than expected" (or over, or matches) under the figure, so it is not told by red alone. Day Closing and the cash report do the same. |

Changes that are not in a shot:

- **Messages read out:** after save, send, refuse or a failure, the message box was added to the page together with its words, and screen readers often skip that. A shared box (`LiveMessage`) now stays in the page while it is empty, takes no room, and gets the words when they come. On Change password, the same alert box that was empty before pressing the button received "New passwords do not match". 40 boxes and the marketing error note use it.
- **States not by colour alone:** the ad limit says "Close to the monthly limit" at 90% or more. The post character count says how many are left when it is close. The chosen piece, line and audience on Quick post carry a tick. Every menu names the current page for screen readers (`aria-current`). The demo database has no published pieces or ad spend, so these did not show.
- **Capture errors:** our own messages pass through as written, even with a number such as 500 in them. Only an error from the AI service gets the plain words.

The sweep ran again over all 44 screens (39 admin screens and 5 record screens) at 390px, 360px and 1280px. It found no unlabelled field, no tap target under 44px, no text under 4.5:1, no code and no sideways scroll. The 📦 placeholder picture is still the one exception.
