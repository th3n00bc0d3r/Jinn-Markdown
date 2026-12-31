; Lists Jinn-Markdown under Settings > Default apps.
!macro customInstall
  WriteRegStr SHELL_CONTEXT "Software\Jinn-Markdown\Capabilities" "ApplicationName" "Jinn-Markdown"
  WriteRegStr SHELL_CONTEXT "Software\Jinn-Markdown\Capabilities" "ApplicationDescription" "Markdown editor and reader"
  WriteRegStr SHELL_CONTEXT "Software\Jinn-Markdown\Capabilities\FileAssociations" ".md" "JinnMarkdown.Document"
  WriteRegStr SHELL_CONTEXT "Software\Jinn-Markdown\Capabilities\FileAssociations" ".markdown" "JinnMarkdown.Document"
  WriteRegStr SHELL_CONTEXT "Software\RegisteredApplications" "Jinn-Markdown" "Software\Jinn-Markdown\Capabilities"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro customUnInstall
  DeleteRegValue SHELL_CONTEXT "Software\RegisteredApplications" "Jinn-Markdown"
  DeleteRegKey SHELL_CONTEXT "Software\Jinn-Markdown"
!macroend
