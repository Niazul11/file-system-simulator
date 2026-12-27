// The files that a new disk starts with.
import { Disk } from './fs/disk';
import { FileSystem } from './fs/file-system';
import { HOME } from './shell/paths';
import { USER } from './shell/shell';

const WELCOME = `Welcome!

This is a small Linux computer in your browser. The files are stored on a
simulated disk and are still here when you come back.

With the mouse
  Right-click anywhere to make a folder or a file.
  Double-click to open. Drag files into a folder to move them.

With the keyboard
  F2 renames, Delete moves to the trash, Ctrl+C and Ctrl+V copy and paste.

With the terminal
  Everything you do with the mouse is shown there as a Linux command.
  It works the other way round too. Try:  mkdir "My folder"
`;

const COUNT = `#!/bin/bash
# Counts the text files in this folder
ls *.txt | wc -l
`;

const SHOPPING = `rice
eggs
onions
green chilli
eggs
tea
`;

const HILLS = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400">
  <rect width="640" height="400" fill="#ffd9a8"/>
  <circle cx="470" cy="130" r="54" fill="#e95420"/>
  <path d="M0 270 170 120 330 280 450 190 640 310V400H0Z" fill="#8c4a6e"/>
  <path d="M0 330 210 230 400 340 540 280 640 330V400H0Z" fill="#4b1f40"/>
</svg>
`;

const BOAT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400">
  <rect width="640" height="400" fill="#bfe3ea"/>
  <rect y="260" width="640" height="140" fill="#2f7f93"/>
  <path d="M310 70V250H180Z" fill="#fff"/>
  <path d="M326 100V250H430Z" fill="#e95420"/>
  <path d="M150 262H480L440 312H200Z" fill="#5b2a1c"/>
</svg>
`;

export function newDisk(): Disk {
  const disk = new Disk();
  FileSystem.format(disk);
  const fs = new FileSystem(disk);
  const text = (path: string, content: string) => fs.writeFile(path, new TextEncoder().encode(content));

  for (const folder of ['/etc', '/home', '/root', '/tmp', '/usr', '/usr/bin', '/var', '/var/log']) fs.makeDirectory(folder);
  text('/etc/hostname', 'linux\n');
  text('/etc/os-release', 'NAME="Linux File Manager"\nID=linux\n');
  text('/etc/passwd', 'root:x:0:0:root:/root:/bin/bash\nuser:x:1000:1000:user:/home/user:/bin/bash\n');
  text('/var/log/boot.log', 'Disk checked: clean\nWelcome to Linux\n');
  fs.setMode('/root', 0o700);
  fs.setMode('/tmp', 0o777);
  fs.makeDirectory(HOME);
  fs.setOwner(HOME, USER);

  fs.user = USER;
  for (const folder of ['Desktop', 'Documents', 'Downloads', 'Pictures']) fs.makeDirectory(`${HOME}/${folder}`);
  text(`${HOME}/Welcome.txt`, WELCOME);
  text(`${HOME}/Documents/shopping.txt`, SHOPPING);
  text(`${HOME}/Documents/ideas.md`, '# Ideas\n\n- Learn ten new Linux commands\n- Sort the photos by year\n');
  text(`${HOME}/Documents/count.sh`, COUNT);
  fs.setMode(`${HOME}/Documents/count.sh`, 0o755);
  text(`${HOME}/Pictures/hills.svg`, HILLS);
  text(`${HOME}/Pictures/boat.svg`, BOAT);
  text(`${HOME}/.bashrc`, "alias ll='ls -la'\n");
  return disk;
}
