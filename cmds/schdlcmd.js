

const { kord, wtype, commands, prefix, storeData, getData, isadminn } = require('../core'); 
const cmdschdl = {}; 
const activeTimers = new Map(); 
let clientInstance = null;  

kord({   
  cmd: "schdlcmd",   
  desc: "schedule a command to run after sometime",   
  fromMe: wtype,   
  type: "bot" 
}, async (m, text, cmd, store) => {   
  try {     
    if (!clientInstance) {     
      clientInstance = m.client;     
    }     
    const chatJid = m.chat;     
    if (!text || !text.trim()) { 
      return m.send(`Usage: ${cmd} 20m ping`); 
    }  
    
    const parsedText = text.trim().split(/\s+/); 
    const timeStr = parsedText[0];  
    const hnd = parsedText[1];  
    const commandTextArgs = parsedText.slice(2).join(" ") || "";  
    
    const timeMatch = timeStr.match(/^(\d+)(s|m|hr|h|d|w)$/i);
    if (!timeMatch) {         
      return m.send(`✘ Invalid time format\nUsage: ${cmd} 10s ping\n${cmd} 30m ping\n${cmd} 2hr ping\n${cmd} 1d ping\n${cmd} 1w ping`);     
    }      
    
    const amount = parseInt(timeMatch[1]);     
    const unit = timeMatch[2].toLowerCase();          
    let milliseconds;     
    switch(unit) {       
      case 's': milliseconds = amount * 1000; break;       
      case 'm': milliseconds = amount * 60 * 1000; break;       
      case 'h':       
      case 'hr': milliseconds = amount * 60 * 60 * 1000; break;       
      case 'd': milliseconds = amount * 24 * 60 * 60 * 1000; break;       
      case 'w': milliseconds = amount * 7 * 24 * 60 * 60 * 1000; break;       
      default: return await m.send("✘ Invalid time unit");     
    }          
    
    if (milliseconds > 7 * 24 * 60 * 60 * 1000) {       
      return await m.send("✘ Maximum schedule time is 7 days");     
    }     
    
    let timeDisplay;     
    if (unit === 's') timeDisplay = `${amount} second${amount > 1 ? 's' : ''}`;     
    else if (unit === 'm') timeDisplay = `${amount} minute${amount > 1 ? 's' : ''}`;     
    else if (unit === 'h' || unit === 'hr') timeDisplay = `${amount} hour${amount > 1 ? 's' : ''}`;     
    else if (unit === 'd') timeDisplay = `${amount} day${amount > 1 ? 's' : ''}`;     
    else if (unit === 'w') timeDisplay = `${amount} week${amount > 1 ? 's' : ''}`;           
    
    const exec = Date.now() + milliseconds;      
    const comm = [         
      ...new Set(             
        commands                
          .flatMap(cmd => cmd.cmd?.split('|') || [])                
          .map(cmd => cmd.trim())                
          .filter(Boolean)         
      )     
    ].sort();     
    
    const realCmd = comm.includes(hnd);         
    if (!realCmd) {         
      return await m.send(`*_✘ Invalid command type, see ${prefix}menu to see availble commands._*`);     
    }     
    
    const found = commands.find(cmd => cmd.cmd && cmd.cmd.split('|').map(v=>v.trim()).includes(hnd));  
    const sender = m.user.number;

    if (found.pm === true || String(found.pm).toLowerCase() === 'true') {     
      const mp = m.chat.endsWith("@s.whatsapp.net");  
      if (!mp) {     
        return m.send("_Pm only command_"); 
      }  
    } 

    if (found.gc === true || String(found.gc).toLowerCase() === 'true') {      
      const cg = m.chat.endsWith("@g.us"); 
      if (!cg) {     
        return m.send("_Group Only Command.._"); 
      }  
    } 

    if (found.adminOnly === true || String(found.adminOnly).toLowerCase() === 'true') {      
      const isAdmin = await isadminn(m, m.sender); 
      if (!isAdmin) {     
        return m.send("_Admin Only Command.._"); 
      }  
    }          
    
    if (found.fromMe === true || String(found.fromMe).toLowerCase() === 'true') { 
      if (!m.isCreator) {     
    return m.send("_Owner only command_");  
   }
    }

    const currentTimersDb = await getData("schdlcmd_timers") || {};     
    cmdschdl[chatJid] = {         
      setBy: m.sender,         
      setAt: Date.now(),         
      cmdtype: realCmd,         
      exectime: exec,         
      cmdargs: commandTextArgs,         
      type: "schdl_cmd"     
    };      
    
    if (!currentTimersDb[chatJid])          
      currentTimersDb[chatJid] = cmdschdl[chatJid];     
    await storeData("schdlcmd_timers", currentTimersDb);     
    await m.send(`✓ Command scheduled for ${timeDisplay}`);      
    
    const timerId = setTimeout(async () => {     
      try {         
        var cmdName = hnd;         
        const mCmd = commands.find((cmd) => {             
          if (!cmd.cmd) return false;             
          const aliases = cmd.cmd.split('|').map((c) => c.trim().toLowerCase());             
          return aliases.some(                 
            (alias) => cmdName === alias || (cmd.DismissPrefix && cmdName === alias)             
          );         
        });                  
        
        if (mCmd && typeof mCmd.function === 'function') {             
          await mCmd.function(m, commandTextArgs, cmdName, store, m.client);         
        }                  
        
        const currentData = await getData('schdlcmd_timers') || {};         
        if (currentData[chatJid]) {             
          delete currentData[chatJid];             
          await storeData('schdlcmd_timers', currentData);         
        }         
        activeTimers.delete(chatJid);     
      } catch (Error) {         
        console.log('schdlcmd error', Error);     
      } 
    }, milliseconds);           
    
    activeTimers.set(chatJid, timerId);     
  } catch (er) {         
    console.log("schdlcmd error", er);         
    return await m.sendErr(er);   
  } 
});