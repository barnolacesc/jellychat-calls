# Call window sizing and fullscreen playback

## ADDED Requirements

### Requirement: Viewers can size an active call independently of playback

The call window SHALL support resizing both camera views together with a mouse, touch or keyboard when space permits. Resizing SHALL preserve the opposite corner and the active media session.

#### Scenario: A viewer changes the size while watching

- **WHEN** a viewer drags the diagonal grip or uses the sizing controls
- **THEN** the remote picture and the local preview scale together within the available area
- **AND** the movie, microphone, camera and call audio continue with their current settings

#### Scenario: The available space changes

- **WHEN** the viewer collapses the call, rotates the device or opens the dock
- **THEN** the temporary constraints leave the preferred width unchanged
- **AND** expanding the call with enough room restores that width until the viewer changes or resets it

### Requirement: The fullscreen page behind a call stays black

The plugin SHALL keep a black document background during a call in Jellyfin Web document fullscreen and release the override when that state ends.

#### Scenario: Controls fade during fullscreen playback

- **WHEN** the call remains visible and the player controls disappear in document fullscreen
- **THEN** the page behind the movie remains black and the player reaches the top of the web viewport
- **AND** leaving fullscreen restores the previous page background
