Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
guardianJs = fso.BuildPath(scriptDir, "startup-guardian.mjs")
shell.Run "node """ & guardianJs & """ --daemon", 0, False
