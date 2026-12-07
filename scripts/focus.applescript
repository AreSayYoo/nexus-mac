on positionOf(targetId, identifiers)
  repeat with i from 1 to count of identifiers
    if ((item i of identifiers) as text) is targetId then return i
  end repeat
  return 0
end positionOf

on focusInProfile(w, p, targetId)
  tell application "/Applications/Dia.app"
    set identifiers to id of every tab of p
    set tabPosition to my positionOf(targetId, identifiers)
    if tabPosition is 0 then return "not_found"
    set targetTab to item tabPosition of (get every tab of p)
    set minimized of w to false
    set visible of w to true
    activate
    if ((name of active profile of w) as text) is not ((name of p) as text) then
      focus p
      delay 0.1
    end if
    focus targetTab
    repeat 12 times
      set selectedId to (id of active tab of w) as text
      if selectedId is targetId and ((id of window 1) as text) is ((id of w) as text) then return "focused"
      delay 0.05
    end repeat
    return "not_confirmed"
  end tell
end focusInProfile

on run argv
  set targetId to item 1 of argv
  set profileName to item 2 of argv
  tell application "/Applications/Dia.app"
    if not running then return "not_running"
    repeat with w in every window
      repeat with p in every profile of w
        if profileName is "" or (name of p as text) is profileName then
          set resultCode to my focusInProfile(w, p, targetId)
          if resultCode is not "not_found" then return resultCode
        end if
      end repeat
    end repeat
  end tell
  return "not_found"
end run
