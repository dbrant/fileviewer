/*
 Copyright (c) 2026 Dmitry Brant.
 http://dmitrybrant.com

 Licensed under the Apache License, Version 2.0 (the "License");
 you may not use this file except in compliance with the License.
 You may obtain a copy of the License at

 http://www.apache.org/licenses/LICENSE-2.0

 Unless required by applicable law or agreed to in writing, software
 distributed under the License is distributed on an "AS IS" BASIS,
 WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 See the License for the specific language governing permissions and
 limitations under the License.
 */

// Names of the folders and Control Panel items that are part of Windows. Many of them aren't folders on a drive.
const LNK_FOLDER_NAMES = {
    "00021400-0000-0000-C000-000000000046": "Desktop", "008CA0B1-55B4-4C56-B8A8-4DE4B299D3BE": "Account Pictures", "00BCFC5A-ED94-4E48-96A1-3F6217F21990": "Roaming Tiles",
    "0139D44E-6AFE-49F2-8690-3DAFCAE6FFB8": "Common Programs", "025A5937-A6BE-4686-A844-36FE4BEC8B6D": "Power Options", "031E4825-7B94-4DC3-B131-E946B44C8DD5": "Libraries",
    "04731B67-D933-450A-90E6-4ACD2E9408FE": "Search", "0482AF6C-08F1-4C34-8C90-E17EC98B1E17": "Public User Tiles", "054FAE61-4DD8-4787-80B6-090220C4B700": "Game Tasks",
    "05D7B0F4-2121-4EFF-BF6B-ED3F69B894D9": "Notification Area Icons", "0762D272-C50A-4BB0-A382-697DCD729B80": "User Profiles", "088E3905-0323-4B02-9826-5D99428E115F": "Downloads",
    "0907616E-F5E6-48D8-9D61-A91C3D28106D": "Remote File Browser", "0AC0837C-BBF8-452A-850D-79D08E667CA7": "This PC", "0C1FD748-B888-443D-9EC3-AD7E22D48808": "ArchiveFolder",
    "0CD7A5C0-9F37-11CE-AE65-08002B2E1262": "Cabinet Shell Folder", "0D4C3DB6-03A3-462F-A0E6-08924C41B5D4": "Search History", "0DB7E03F-FC29-4DC6-9020-FF41B59E513A": "3D Objects",
    "0DDD015D-B06C-45D5-8C4C-F59713854639": "Local Pictures", "0DF44EAA-FF21-4412-828E-260A8728E7F1": "Taskbar and Navigation", "0F214138-B1D3-4A90-BBA9-27CBC0C5389A": "Sync Setup Folder",
    "1206F5F1-0569-412C-8FEC-3204630DFB70": "Credential Manager", "12D4C69E-24AD-4923-BE19-31321C43A767": "Retail Demo", "15CA69B3-30EE-49C1-ACE1-6B5EC372AFB5": "Sample Playlists",
    "15EAE92E-F17A-4431-9F28-805E482DAFD4": "Get Programs", "1777F761-68AD-4D8A-87BD-30B759FA33DD": "Favorites", "17CD9488-1228-4B2F-88CE-4298E93E0966": "Default Programs",
    "18989B1D-99B5-455B-841C-AB7C74E4DDFC": "Videos", "190337D1-B8CA-4121-A639-6D472D16972A": "Search Home", "1A6FDBA2-F42D-4358-A798-B74D745926C5": "Recorded TV Library",
    "1AC14E77-02E7-4E5D-B744-2EB1AE5198B7": "System", "1B3EA5DC-B587-4786-B4EF-BD1DC332AEAE": "Libraries", "1C2AC1DC-4358-4B6C-9733-AF21156576F0": "Device",
    "1CF1260C-4DD0-4EBB-811F-33C572699FDE": "Music", "1E87508D-89C2-42F0-8A7E-645A0F50CA58": "Applications", "1F3427C8-5C10-4210-AA03-2EE45287D668": "User Pinned",
    "1FA9085F-25A2-489B-85D4-86326EEDCD87": "Manage Wireless Networks", "208D2C60-3AEA-1069-A2D7-08002B30309D": "Network", "20D04FE0-3AEA-1069-A2D8-08002B30309D": "This PC",
    "2112AB0A-C86A-4FFE-A368-0DE96E47012E": "Music Library", "21EC2020-3AEA-1069-A2DD-08002B30309D": "Control Panel", "2227A280-3AEA-1069-A2DE-08002B30309D": "Printers",
    "22877A6D-37A1-461A-91B0-DBDA5AAEBC99": "Recent folders", "2400183A-6185-49FB-A2D8-4A392A602BA3": "Public Videos", "241D7C96-F8BF-4F85-B01F-E2B043341A4B": "RemoteApp and Desktop Connections",
    "24AD3AD4-A569-4530-98E1-AB02F9417AA8": "Pictures", "24D89E24-2F19-4534-9DDE-6A6671FBB8FE": "OneDrive Documents", "2559A1F0-21D7-11D4-BDAF-00C04F60B9F0": "Search",
    "2559A1F2-21D7-11D4-BDAF-00C04F60B9F0": "Windows Security", "2559A1F3-21D7-11D4-BDAF-00C04F60B9F0": "Run...", "2559A1F5-21D7-11D4-BDAF-00C04F60B9F0": "E-mail",
    "2559A1F7-21D7-11D4-BDAF-00C04F60B9F0": "Set Program Access and Computer Defaults", "267CF8A9-F4E3-41E6-95B1-AF881BE130FF": "Location Folder",
    "26EE0668-A00A-44D7-9371-BEB064C98683": "Control Panel", "28803F59-3A75-4058-995F-4EE5503B023C": "Bluetooth Devices", "289978AC-A101-4341-A817-21EBA7FD046D": "Sync Center Conflict Folder",
    "289A9A43-BE44-4057-A41B-587A76D7E7F9": "Sync Results Folder", "289AF617-1CC3-42A6-926C-E6A863F0E3BA": "Media Servers", "2965E715-EB66-4719-B53F-1672673BBEFA": "Results Folder",
    "2A00375E-224C-49DE-B8D1-440DF7EF3DDC": "Localized Resources Dir", "2B0F765D-C0E9-4171-908E-08A611B84FF6": "Cookies", "2B20DF75-1EDA-4039-8097-38798227D5B7": "Camera Roll Library",
    "2C36C0AA-5812-4B87-BFD0-4CD0DFB19B39": "Original Images", "2E9E59C0-B437-4981-A647-9C34B9B90891": "Sync Setup Folder", "2F6CE85C-F9EE-43CA-90C7-8A9BD53A2467": "FileHistoryDataSource",
    "2F8B40C2-83ED-48EE-B383-A1F157EC6F9A": "Recorded Calls", "3080F90D-D7AD-11D9-BD98-0000947B0257": "Show desktop", "3080F90E-D7AD-11D9-BD98-0000947B0257": "Switch between windows",
    "31C0DD25-9439-4F12-BF41-7FF4EDA38722": "3D Objects", "3214FAB5-9757-4298-BB61-92A9DEAA44FF": "Public Music", "323CA680-C24D-4099-B94D-446DD2D7249E": "Favorites",
    "339719B5-8C47-4894-94C2-D8F77ADD44A6": "OneDrive Pictures", "33E28130-4E1E-4676-835A-98395C3BC3BB": "Pictures", "352481E8-33BE-4251-BA85-6007CAEDCF9D": "Internet Cache",
    "35286A68-3C57-41A1-BBB1-0EAE73D76C95": "Local Videos", "35786D3C-B075-49B9-88DD-029876E11C01": "Portable Devices", "374DE290-123F-4565-9164-39C4925E467B": "Downloads",
    "3936E9E4-D92C-4EEE-A85A-BC16D5EA0819": "Frequent folders", "3ADD1653-EB32-4CB0-BBD7-DFA0ABB5ACCA": "Pictures", "3B193882-D3AD-4EAB-965A-69829D1FB59F": "Saved Pictures",
    "3D644C9B-1FB8-4F30-9B45-F670235F79C0": "Public Downloads", "3DB40B20-2A30-4DBE-917E-771DD21DD099": "Current App Mods", "3DFDF296-DBEC-4FB4-81D1-6A3438BCF4DE": "Music",
    "3EB685DB-65F9-4CF6-A03A-E3EF65729F3D": "Application data (roaming)", "4026492F-2F69-46B8-B9BF-5654FC07E423": "Windows Defender Firewall",
    "40419485-C444-4567-851A-2DD7BFA1684D": "Phone and Modem", "4234D49B-0245-4DF3-B780-3893943456E1": "Applications", "4336A54D-038B-4685-AB02-99BB52D3FB8B": "Public",
    "43668BF8-C14E-49B2-97C9-747784D784B7": "Sync Manager Folder", "450D8FBA-AD25-11D0-98A8-0800361B1103": "My Documents", "4564B25E-30CD-4787-82BA-39E73A750B14": "Recent Items Instance Folder",
    "48DAF80B-E6CF-4F4E-B800-0E69D84EE384": "Public Libraries", "48E7CAAB-B918-4E58-A94D-505519C795DC": "Start Menu", "491E922F-5643-4AF4-A7EB-4E7A138D8174": "Videos Library",
    "4BD8D571-6D19-48D3-BE97-422220080E43": "Music", "4BFEFB45-347D-4006-A5BE-AC0CB0567192": "Conflict Folder", "4C5C32FF-BB9D-43B0-B5B4-2D72E54EAAA4": "Saved Games",
    "4D9F7874-4E0C-4904-967B-40B0D20C3E4B": "Internet", "52205FD8-5DFB-447D-801A-D0B52F2E83E1": "File Explorer", "52528A6B-B9E3-4ADD-B60D-588C2DBA842D": "Home Group",
    "52A4F021-7B75-48A9-9F6B-4B87A210BC8F": "Quick Launch", "5399E694-6CE5-4D6C-8FCE-1D8870FDCBA0": "Control Panel", "559D40A3-A036-40FA-AF61-84CB430A4D34": "App Data Program Data",
    "56784854-C6CB-462B-8169-88E350ACB882": "Contacts", "59031A47-3F72-44A7-89C5-5595FE6B30EE": "User profile", "5B934B42-522B-4C34-BBFE-37A3EF7B9C90": "This Device",
    "5CD7AEE2-2219-4A67-B85D-6C9CE15660CB": "User Program Files", "5CE4A5E9-E4EB-479D-B89F-130C02886155": "Device Metadata Store", "5E5F29CE-E0A8-49D3-AF32-7A7BDC173478": "This PC",
    "5E6C858F-0E22-4760-9AFE-EA3317B67173": "Profile", "5EA4F148-308C-46D7-98A9-49041B1DD468": "Windows Mobility Center", "5ED4F38C-D3FF-4D61-B506-6820320AEBFE": "All Settings",
    "60632754-C523-4B62-B45C-4172DA012619": "User Accounts", "625B53C3-AB48-4EC1-BA1F-A1EF4146FC19": "Start Menu", "62AB5D82-FDC1-4DC3-A9DD-070D1D495D97": "Program Data",
    "62D8ED13-C9D0-4CE8-A914-47DD628FB1B0": "Region", "6365D5A7-0F0D-45E5-87F6-0DA56B6A4F7D": "Common Files (64-bit)", "63DA6EC0-2E98-11CF-8D82-444553540000": "Microsoft FTP Folder",
    "645FF040-5081-101B-9F08-00AA002F954E": "Recycle Bin", "6785BFAC-9D2D-4BE5-B7E2-59937E8FB80A": "Homegroup", "679F85CB-0220-4080-B29B-5540CC05AAB6": "Quick access",
    "67CA7650-96E6-4FDD-BB43-A8E774F73A57": "HomeGroup", "69D2CF90-FC33-4FB7-9A0C-EBB0F0FCB43C": "Photo Albums", "6C8EEC18-8D75-41B2-A177-8831D59D2D50": "Mouse",
    "6D809377-6AF0-444B-8957-A3773F02200E": "Program Files (64-bit)", "6DFD7C5C-2451-11D3-A299-00C04F8EF6AF": "File Explorer Options",
    "6F0CD92B-2E97-45D1-88FF-B0D186B8DEDD": "Network Connections", "7007ACC7-3202-11D1-AAD2-00805FC1270E": "Network Connections", "71D99464-3B6B-475C-B241-E15883207529": "Sync Results Folder",
    "724EF170-A42D-4FEF-9F26-B60E846FBA4F": "Administrative Tools", "725BE8F7-668E-4C7B-8F90-46BDB0936430": "Keyboard", "72B36E70-8700-42D6-A7F7-C9AB3323EE51": "Search Connector Folder",
    "74246BFC-4C96-11D0-ABEF-0020AF6B0B7A": "Device Manager", "767E6811-49CB-4273-87C2-20F355E1085B": "OneDrive Camera Roll", "76FC4E2D-D6AD-4519-A663-37BD56068185": "Printers",
    "7AD67899-66AF-43BA-9156-6AAD42E6C596": "All App Mods", "7B0DB17D-9CD2-4A93-9733-46CC89022E7C": "Documents Library", "7B396E54-9EC5-4300-BE0A-2482EBAE1A26": "Sidebar Default Parts",
    "7B81BE6A-CE2B-4676-A29E-EB907A5126C5": "Programs and Features", "7BD29E00-76C1-11CF-9DD0-00A0C9034933": "Temporary Internet Files",
    "7BD29E01-76C1-11CF-9DD0-00A0C9034933": "Temporary Internet Files", "7BE16610-1F7F-44AC-BFF0-83E15F2FFCA1": "App Data Documents",
    "7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E": "Program Files (32-bit)", "7CFBEFBC-DE1F-45AA-B843-A542AC536CC9": "App Data Favorites", "7D1D3A04-DEBB-4115-95CF-2F29DA2920DA": "Saved Searches",
    "7D83EE9B-2244-4E70-B1F5-5393042AF1E4": "Local Downloads", "7E636BFE-DFA9-4D5E-B456-D7B39851D8A9": "Search Templates", "80F3F1D5-FECA-45F3-BC32-752C152E456E": "Tablet PC Settings",
    "82A5EA35-D9CD-47C5-9629-E15D2F714E6E": "Common Startup", "82A74AEB-AEB4-465C-A014-D097EE346D63": "Control Panel", "859EAD94-2E85-48AD-A71A-0969CB56A6CD": "Sample Videos",
    "863AA9FD-42DF-457B-8E4D-0DE1B8015C60": "Printers", "871C5380-42A0-1069-A2EA-08002B30309D": "The Internet", "877CA5AC-CB41-4842-9C69-9136E42D47E2": "File Backup Index",
    "87D66A43-7B11-4A28-9811-C86EE395ACF7": "Indexing Options", "8983036C-27C0-404B-8F08-102D10DCFD74": "Send To", "8AD10C31-2ADB-4296-A8F7-E4701232C972": "Resource Dir",
    "8E908FC9-BECC-40F6-915B-F4CA0E70D03D": "Network and Sharing Center", "905E63B6-C1BF-494E-B29C-65B732D3D21A": "Program Files", "9274BD8D-CFD1-41C3-B35E-B13F55A758F4": "Print Hood",
    "93412589-74D4-4E4E-AD0E-E0CB621440FD": "Font settings", "98EC0E18-2098-4D44-8644-66979315A281": "Search (e-mail)", "992CFFA0-F557-101A-88EC-00DD010CCC48": "Network Connections",
    "9A096BB5-9DC3-4D1C-8526-C3CBF991EA4E": "IE RSS Feeds Folder", "9B74B6A3-0DFD-4F11-9E78-5F7800F2E772": "Home Group Current User", "9C60DE1E-E5FC-40F4-A487-460851A8D915": "AutoPlay",
    "9C73F5E5-7AE7-4E32-A8E8-8D23B85255BF": "Sync Center", "9DB7A13C-F208-4981-8353-73CC61AE2783": "Previous Versions", "9E3995AB-1F9C-4F13-B827-48B24B6C7174": "User Pinned",
    "9E52AB10-F80D-49DF-ACB8-4330F5687855": "CD Burning", "9FE63AFD-59CF-4419-9775-ABCC3849F861": "Recovery", "A0953C92-50DC-43BF-BE83-3742FED03C9C": "Videos",
    "A0C69A99-21C8-4671-8703-7934162FCF1D": "Local Music", "A302545D-DEFF-464B-ABE8-61C8648D939B": "Users Libraries", "A305CE99-F527-492B-8B1A-7E76FA98D6E4": "App Updates",
    "A3918781-E5F2-4890-B3D9-A7E54332328C": "Application Shortcuts", "A3DD4F92-658A-410F-84FD-6FBBBEF2FFFE": "Internet Options", "A4115719-D62E-491D-AA7C-E74B8BE3B067": "Common Start Menu",
    "A440879F-87A0-4F7D-B700-0207B966194A": "Common Start Menu Places", "A520A1A4-1780-4FF6-BD18-167343C5AF16": "Application data (local, low)",
    "A52BBA46-E9E1-435F-B3D9-28DAA648C0F6": "OneDrive", "A5A3563A-5755-4A6F-854E-AFA3230B199F": "Library Folder", "A63293E8-664E-48DB-A079-DF759E0509F7": "Templates",
    "A6482830-08EB-41E2-84C1-73920C2BADB9": "Removable Storage Devices", "A75D362E-50FC-4FB7-AC2C-A8BEAA314493": "Sidebar Parts", "A77F5D77-2E2B-44C3-A6A2-ABA601054A51": "Programs",
    "A8A91A66-3A7D-4424-8D24-04E180695C7A": "Devices and Printers", "A8CDFF1C-4878-43BE-B5FD-F8091C1C60D0": "Documents", "A990AE9F-A03B-4E80-94BC-9912D7504104": "Pictures Library",
    "AAA8D5A5-F1D6-4259-BAA8-78E7EF60835E": "Roamed Tile Images", "AB5FB87B-7CE2-4F83-915D-550846C9537B": "Camera Roll", "AE50C081-EBD2-438A-8655-8A092E34987A": "Recent",
    "B250C668-F57D-4EE1-A63C-290EE7D1AA1F": "Sample Music", "B2B4A4D1-2754-4140-A2EB-9A76D9D7CDC6": "Linux", "B2C5E279-7ADD-439F-B28C-C41FE1BBF672": "App Data Desktop",
    "B2C761C6-29BC-4F19-9251-E6195265BAF1": "Color Management", "B3EB08D3-A1F3-496B-865A-42B536CDA0EC": "Local Storage", "B4BFCC3A-DB2C-424C-B029-7FE99A87C641": "Desktop",
    "B6EBFB86-6907-413C-9AF7-4FC2ABF07CC5": "Public Pictures", "B7534046-3ECB-4C18-BE4E-64CD4CB7D6AC": "Recycle Bin", "B7BEDE81-DF94-4682-A7D8-57A52620B86F": "Screenshots",
    "B94237E7-57AC-4347-9151-B08C6C32D1F7": "Common Templates", "B97D20BB-F46A-4C97-BA10-5E3608430854": "Startup", "B98A2BEA-7D42-4558-8BD1-832F41BAC6FD": "Backup and Restore (Windows 7)",
    "BB06C0E4-D293-4F75-8A90-CB05B6477EEE": "System", "BB64F8A7-BEE7-4E1A-AB8D-7D8273F7FDB6": "Security and Maintenance", "BCB5256F-79F6-4CEE-B725-DC34E402FD46": "Implicit App Shortcuts",
    "BCBD3057-CA5C-4622-B42D-BC56DB0AE516": "User Program Files Common", "BD84B380-8CA2-1069-AB1D-08000948F534": "Fonts", "BFB9D5E0-C6A9-404C-B2B2-AE6DB6AF4968": "Links",
    "C1BAE2D0-10DF-4334-BEDD-7AA20B227A9D": "Common OEM Links", "C3F2459E-80D6-45DC-BFEF-1F769F2BE730": "OneDrive Music", "C4900540-2379-4C75-844B-64E6FAF8716B": "Sample Pictures",
    "C4AA340D-F20F-4863-AFEF-F87EF2E6BA25": "Public Desktop", "C58C4893-3BE0-4B45-ABB5-A63E4B8C8651": "Troubleshooting", "C5ABBF53-E17F-4121-8900-86626FC2C973": "Net Hood",
    "C870044B-F49E-4126-A9C3-B52A1FF411E8": "Ringtones", "CAC52C1A-B53D-4EDC-92D7-6B2E8AC19434": "Games", "D0384E7D-BAC3-4797-8F14-CBA229B392B5": "Administrative Tools (all users)",
    "D17D1D6D-CC3F-4815-8FE3-607E7D5D10B3": "Text to Speech", "D20BEEC4-5CA8-4905-AE3B-BF251EA09B53": "Network", "D20EA4E1-3957-11D2-A40B-0C5020524153": "Windows Tools",
    "D3162B92-9365-467A-956B-92703ACA08AF": "Documents", "D34A6CA6-62C2-4C34-8A7C-14709C1AD938": "Common Places FS Folder", "D450A8A1-9568-45C7-9C0E-B4F9FB4537BD": "Installed Updates",
    "D555645E-D4F8-4C29-A827-D93C859C4F2A": "Ease of Access Center", "D65231B0-B2F1-4857-A4CE-A8E7C6EA7D27": "System (32-bit)", "D9DC8A3B-B784-432E-A781-5A1130A75963": "History",
    "D9EF8727-CAC2-4E60-809E-86F80A666C91": "BitLocker Drive Encryption", "DBE8E08E-3053-4BBC-B183-2A7B2B191E59": "Development Files", "DE61D971-5EBC-4F02-A3A9-6C82895E5C04": "Add New Programs",
    "DE92C1C7-837F-4F69-A3BB-86E631204A23": "Playlists", "DE974D24-D9C6-4D3E-BF91-F4455120B917": "Common Files (32-bit)", "DEBF2536-E1A8-4C59-B6A2-414586476AEA": "Public Game Tasks",
    "DF7266AC-9274-4867-8D55-3BD661DE872D": "Programs and Features", "DFDF76A2-C82A-4D63-906A-5644AC457385": "Public", "E25B5812-BE88-4BD9-94B0-29233477B6C3": "Saved Pictures Library",
    "E2E7934B-DCE5-43C4-9576-7FE4F75E7480": "Date and Time", "E555AB60-153B-4D17-9F04-A5FE99FC15EC": "Public Ringtones", "E88865EA-0E1C-4E20-9AA6-EDCD0212C87C": "Gallery",
    "E88DCCE0-B7B3-11D1-A9F0-00AA0060FA31": "CompressedFolder", "ECDB0924-4208-451E-8EE0-373C0956DE16": "Work Folders", "ED4824AF-DCE4-45A8-81E2-FC7965083634": "Public Documents",
    "ED7BA470-8E54-465E-825C-99712043E01C": "All Tasks", "ED834ED6-4B5A-4BFE-8F11-A626DCB6A921": "Personalization", "EDC0FE71-98D8-4F4A-B920-C8DC133CB165": "App Captures",
    "EE32E446-31CA-4ABA-814F-A5EBD2FD6D5E": "Search (offline files)", "F02C1A0D-BE21-4350-88B0-7367FC96EF3C": "Network", "F1B32785-6FBA-4FCF-9D55-7B8E7F157091": "Application data (local)",
    "F26305EF-6948-40B9-B255-81453D09C785": "Start Menu All Programs", "F2DDFC82-8F12-4CDD-B7DC-D4FE1425AA4D": "Sound", "F38BF404-1D43-42F2-9305-67DE0B28FC23": "Windows",
    "F3CE0F7C-4901-4ACC-8648-D5D44B04EF8F": "Users Files", "F42EE2D3-909F-4907-8871-4C22FC0BF756": "Local Documents", "F5FB2C77-0E2F-4A16-A381-3E560C68BC83": "Removable Drives",
    "F6B6E965-E9B2-444B-9286-10C9152EDBC5": "File History", "F7F1ED05-9F6D-47A2-AAAE-29D317C6F066": "Common Files", "F8278C54-A712-415B-B593-B77A2BE0DDA9": "This Device",
    "F82DF8F7-8B9F-442E-A48C-818EA735FF9B": "Pen and Touch", "F86FA3AB-70D2-4FC7-9C99-FCBF05467F3A": "Videos", "F8C2AB3B-17BC-41DA-9758-339D7DBF2D88": "Previous Versions Results Folder",
    "F942C606-0914-47AB-BE56-1321B8035096": "Storage Spaces", "FD228CB7-AE11-4AE3-864C-16F3910AB8FE": "Fonts", "FDD39AD0-238F-46AF-ADB4-6C85480369C7": "Documents",
    "FF393560-C2A7-11CF-BFF4-444553540000": "History"
};

// Names of properties, by the ID of their set and their number
const LNK_PROPERTY_NAMES = {
    "0C570607-0396-43DE-9D61-E321D7DF5026": {
        1: "Console.ForceV2", 2: "Console.WrapText", 3: "Console.FilterOnPaste", 4: "Console.CtrlKeysDisabled", 5: "Console.LineSelection", 6: "Console.WindowTransparency"
    },
    "0CEF7D53-FA64-11D1-A203-0000F81FEDEE": { 3: "FileDescription", 4: "FileVersion", 5: "InternalName", 6: "OriginalFileName", 7: "Software.ProductName", 9: "Trademarks" },
    "28636AA6-953D-11D2-B5D6-00C04FD918D0": {
        0: "FindData", 2: "DescriptionID", 5: "ComputerName", 6: "NamespaceCLSID", 8: "ItemPathDisplayNarrow", 9: "PerceivedType", 11: "ItemType", 12: "FileCount", 14: "TotalFileSize",
        24: "ParsingName", 25: "SFGAOFlags", 29: "ContainedItems", 30: "ParsingPath", 33: "IsSendToTarget", 37: "ItemSubType"
    },
    "446D16B1-8DAD-4870-A748-402EA43D788C": { 100: "ThumbnailCacheId", 104: "VolumeId" },
    "46588AE2-4CBC-4338-BBFC-139326986DCE": { 4: "SID of the user" },
    "4684FE97-8765-4842-9C13-F006447B178C": { 100: "RecordedTV.OriginalBroadcastDate" },
    "49691C90-7E17-101A-A91C-08002B2ECDA9": { 3: "Search.Rank", 4: "Search.HitCount", 5: "Search.EntryID", 9: "ItemUrl", 21: "Search.QueryPropertyHits", 29: "Search.MatchKind" },
    "502CFEAB-47EB-459C-B960-E6D8728F7701": { 100: "ZoneIdentifier", 101: "LastWriterPackageFamilyName", 102: "AppZoneIdentifier" },
    "6D748DE2-8D38-4CC3-AC60-F009B057C557": {
        2: "RecordedTV.EpisodeName", 3: "RecordedTV.ProgramDescription", 4: "RecordedTV.Credits", 5: "RecordedTV.StationCallSign", 7: "RecordedTV.ChannelNumber",
        12: "RecordedTV.IsClosedCaptioningAvailable", 13: "RecordedTV.IsRepeatBroadcast", 14: "RecordedTV.IsSAP", 15: "RecordedTV.DateContentExpires", 16: "RecordedTV.IsATSCContent",
        17: "RecordedTV.IsDTVContent", 18: "RecordedTV.IsHDContent"
    },
    "841E4F90-FF59-4D16-8947-E81BBFFAB36D": { 16: "Software.DateLastUsed" },
    "86D40B4D-9069-443C-819A-2A54090DCCEC": {
        2: "Tile.SmallLogoPath", 4: "Tile.Background", 5: "Tile.Foreground", 11: "Tile.LongDisplayName", 12: "Tile.Square150x150LogoPath", 13: "Tile.Wide310x150LogoPath",
        19: "Tile.Square310x310LogoPath", 20: "Tile.Square70x70LogoPath"
    },
    "9B174B34-40FF-11D2-A27E-00C04FC30871": { 4: "FileOwner" },
    "9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3": {
        2: "AppUserModel.RelaunchCommand", 3: "AppUserModel.RelaunchIconResource", 4: "AppUserModel.RelaunchDisplayNameResource", 5: "AppUserModel.ID", 6: "AppUserModel.IsDestListSeparator",
        8: "AppUserModel.ExcludeFromShowInNewInstall", 9: "AppUserModel.PreventPinning", 11: "AppUserModel.IsDualMode", 12: "AppUserModel.StartPinOption",
        14: "AppUserModel.PackageRelativeApplicationID", 15: "AppUserModel.PackageInstallPath", 17: "AppUserModel.PackageFamilyName", 21: "AppUserModel.PackageFullName",
        26: "AppUserModel.ToastActivatorCLSID", 31: "AppUserModel.VisualElementsManifestHintPath", 37: "AppUserModel.UninstallCommand", 38: "AppUserModel.SettingsCommand"
    },
    "B725F130-47EF-101A-A5F1-02608C9EEBAC": {
        2: "ItemFolderNameDisplay", 4: "ItemTypeText", 10: "ItemNameDisplay", 12: "Size", 13: "FileAttributes", 14: "DateModified", 15: "DateCreated", 16: "DateAccessed", 18: "FileAllocationSize",
        19: "Search.Contents", 21: "FileFRN", 23: "ItemNameSortOverride", 24: "ItemNameDisplayWithoutExtension", 25: "FolderNameDisplay"
    },
    "B9B4B3FC-2B51-4A42-B5D8-324146AFCF25": { 2: "Link.TargetParsingPath", 3: "Link.Status", 5: "Link.Comment", 8: "Link.TargetSFGAOFlags" },
    "C9944A21-A406-48FE-8225-AEC7E24C211B": {
        2: "PropList.FullDetails", 3: "PropList.TileInfo", 4: "PropList.InfoTip", 5: "PropList.QuickTip", 6: "PropList.PreviewTitle", 8: "PropList.PreviewDetails", 9: "PropList.ExtendedTileInfo",
        10: "PropList.FileOperationPrompt", 11: "PropList.ConflictPrompt", 13: "PropList.ContentViewModeForBrowse", 14: "PropList.ContentViewModeForSearch", 17: "InfoTipText",
        500: "LayoutPattern.ContentViewModeForBrowse", 501: "LayoutPattern.ContentViewModeForSearch"
    },
    "D0A04F0A-462A-48A4-BB2F-3706E88DBD7D": { 100: "ItemAuthors" },
    "D5CDD502-2E9C-101B-9397-08002B2CF9AE": {
        2: "Category", 3: "Document.PresentationFormat", 4: "Document.ByteCount", 5: "Document.LineCount", 6: "Document.ParagraphCount", 7: "Document.SlideCount", 8: "Document.NoteCount",
        9: "Document.HiddenSlideCount", 10: "Document.MultimediaClipCount", 14: "Document.Manager", 15: "Company", 26: "ContentType", 27: "ContentStatus", 28: "Language", 29: "Document.Version"
    },
    "DA5D0862-6E76-4E1B-BABD-70021BD25494": { 100: "GPS.Speed" },
    "DABD30ED-0043-4789-A7F8-D013A4736622": { 100: "ItemFolderPathDisplayNarrow" },
    "DE00DE32-547E-4981-AD4B-542F2E9007D8": { 100: "PropGroup.Camera" },
    "E3E0584C-B788-4A5A-BB20-7F5A44C9ACDD": {
        2: "Message.BccAddress", 3: "Message.BccName", 4: "Message.CcAddress", 5: "Message.CcName", 6: "ItemFolderPathDisplay", 7: "ItemPathDisplay", 9: "Communication.AccountName", 10: "IsRead",
        11: "Importance", 12: "FlagStatus", 13: "Message.FromAddress", 14: "Message.FromName", 15: "Message.Store", 16: "Message.ToAddress", 17: "Message.ToName", 18: "Contact.WebPage",
        19: "Message.DateSent", 20: "Message.DateReceived", 21: "Message.AttachmentNames"
    },
    "F29F85E0-4FF9-1068-AB91-08002B27B3D9": {
        2: "Title", 3: "Subject", 4: "Author", 5: "Keywords", 6: "Comment", 7: "Document.Template", 8: "Document.LastAuthor", 9: "Document.RevisionNumber", 10: "Document.TotalEditingTime",
        11: "Document.DatePrinted", 12: "Document.DateCreated", 13: "Document.DateSaved", 14: "Document.PageCount", 15: "Document.WordCount", 16: "Document.CharacterCount", 17: "Thumbnail",
        18: "ApplicationName", 19: "Document.Security", 24: "HighKeywords", 25: "LowKeywords", 26: "MediumKeywords", 27: "ThumbnailStream"
    },
    "FCEFF153-E839-4CF3-A9E7-EA22832094B8": {
        100: "FileOfflineAvailabilityStatus", 101: "FolderKind", 103: "SyncTransferStatus", 104: "TransferPosition", 105: "TransferSize", 106: "TransferOrder", 107: "LastSyncError",
        108: "StorageProviderId", 109: "StorageProviderError", 110: "StorageProviderStatus", 111: "StorageProviderShareStatuses", 112: "StorageProviderFileRemoteUri",
        113: "CachedFileUpdaterContentIdForStream", 114: "CachedFileUpdaterContentIdForConflictResolution", 115: "RemoteConflictingFile", 117: "StorageProviderSharingStatus", 128: "LastSyncWarning",
        131: "ContentUri", 132: "ContentId"
    }
};
