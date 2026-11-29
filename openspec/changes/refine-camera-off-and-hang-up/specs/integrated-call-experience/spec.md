# Alpha 2 Call Control Requirements

## ADDED Requirements

### Requirement: Call overlays identify camera-off states and the end-call action

The integration SHALL display a camera-off avatar for the local or remote participant after their explicit camera-off action and SHALL provide a named, keyboard-operable hang-up control in expanded and collapsed overlays.

#### Scenario: A viewer turns their camera off and back on

- **WHEN** an active participant turns their camera off
- **THEN** their capture track stops and both viewers see the appropriate avatar
- **AND** call audio continues
- **AND** the video feed returns after the participant explicitly enables their camera again

#### Scenario: A viewer ends a collapsed call during synchronized playback

- **WHEN** the viewer focuses the named call-end control and activates it from the keyboard
- **THEN** both clients release call media and synchronized playback continues
