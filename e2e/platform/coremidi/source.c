// One named CoreMIDI virtual source controlled over stdin. The browser runs in a
// separate process and can see this endpoint only through the macOS MIDI server.
#include <stdint.h>
#include <stdio.h>
#include <string.h>

static int voice_word(const char *message, uint32_t *word) {
  unsigned status, first, second;
  char extra;
  if (sscanf(message, "%u %u %u %c", &status, &first, &second, &extra) != 3 ||
      status < 0x80 || status > 0xef || first > 127 || second > 127)
    return 0;
  if (((status >> 4) == 0xc || (status >> 4) == 0xd) && second != 0) return 0;
  // Universal MIDI Packet type 2, group zero, MIDI 1 channel voice.
  *word = 0x20000000u | (status << 16) | (first << 8) | second;
  return 1;
}

#ifdef __APPLE__
#include <CoreFoundation/CoreFoundation.h>
#include <CoreMIDI/CoreMIDI.h>
#include <mach/mach_time.h>

static MIDIClientRef client;
static MIDIEndpointRef endpoint;
static MIDIEndpointRef return_endpoint;
static MIDIEndpointRef probe_destination;
static SInt32 stable_id;
static void notify(const MIDINotification *notification, void *unused) {
  (void)notification;
  (void)unused;
}
static int create_source(void) {
  if (endpoint != 0) return 1;
  const CFStringRef name = CFSTR("CHROMAFORGE CoreMIDI Fixture");
  OSStatus code = MIDISourceCreateWithProtocol(client, name, kMIDIProtocol_1_0, &endpoint);
  if (code) return (int)code;
  if (stable_id) {
    code = MIDIObjectSetIntegerProperty(endpoint, kMIDIPropertyUniqueID, stable_id);
    if (code) return (int)code;
  }
  code = MIDIObjectGetIntegerProperty(endpoint, kMIDIPropertyUniqueID, &stable_id);
  if (code) return (int)code;
  CFStringRef display_name = NULL;
  char text[512];
  code = MIDIObjectGetStringProperty(endpoint, kMIDIPropertyDisplayName, &display_name);
  if (code) return (int)code;
  Boolean valid = CFStringGetCString(display_name, text, sizeof(text), kCFStringEncodingUTF8);
  CFRelease(display_name);
  if (!valid) return 1;
  printf("OK create %d %s\n", (int)stable_id, text);
  return 0;
}
static int drop_source(void) {
  if (!endpoint) return 1;
  OSStatus code = MIDIEndpointDispose(endpoint);
  if (!code) endpoint = 0;
  return (int)code;
}
static int send_to(MIDIEndpointRef target, uint32_t word) {
  if (!target) return 1;
  MIDIEventList events;
  MIDIEventPacket *packet = MIDIEventListInit(&events, kMIDIProtocol_1_0);
  if (!MIDIEventListAdd(&events, sizeof(events), packet, mach_absolute_time(), 1, &word)) return 1;
  return (int)MIDIReceivedEventList(target, &events);
}
// A separate OS destination and source exercise Chrome's real output/input
// round trip without interrupting the musician-facing hotplug fixture.
static int create_loopback(void) {
  if (return_endpoint || probe_destination) return 1;
  OSStatus code = MIDISourceCreateWithProtocol(client, CFSTR("CHROMAFORGE Probe Return"),
                                                kMIDIProtocol_1_0, &return_endpoint);
  if (code) return (int)code;
  MIDIEndpointRef target = return_endpoint;
  code = MIDIDestinationCreateWithProtocol(client, CFSTR("CHROMAFORGE Probe Send"),
      kMIDIProtocol_1_0, &probe_destination,
      ^(const MIDIEventList *events, void *unused) {
        (void)unused;
        const MIDIEventPacket *packet = &events->packet[0];
        for (UInt32 i = 0; i < events->numPackets; ++i) {
          for (UInt32 j = 0; j < packet->wordCount; ++j) {
            uint32_t word = packet->words[j];
            if ((word & 0xffff0000u) == 0x20af0000u) (void)send_to(target, word);
          }
          packet = MIDIEventPacketNext(packet);
        }
      });
  return (int)code;
}
#endif

int main(int argc, char **argv) {
  setvbuf(stdout, NULL, _IOLBF, 0);
  char line[256];
  if (argc == 2 && strcmp(argv[1], "--pack") == 0) {
    while (fgets(line, sizeof(line), stdin)) {
      uint32_t word;
      if (!voice_word(line,&word)) return 2;
      printf("%08x\n", (unsigned)word);
    }
    return 0;
  }
#ifdef __APPLE__
  if (argc != 1) return 2;
  OSStatus opened = MIDIClientCreate(CFSTR("CHROMAFORGE Native Acceptance"), notify, NULL, &client);
  if (opened) { fprintf(stderr, "MIDIClientCreate: %d\n", (int)opened); return 1; }
  puts("OK ready");
  while (fgets(line, sizeof(line), stdin)) {
    line[strcspn(line, "\r\n")] = 0;
    int result = 1;
    if (strcmp(line,"create")==0) {
      result=create_source();
    } else if (strcmp(line,"loopback")==0) {
      result=create_loopback();
      if(!result)puts("OK loopback");
    } else if (strcmp(line,"drop")==0) {
      result=drop_source();
      if(!result)puts("OK drop");
    } else if (strcmp(line,"quit")==0) {
      puts("OK quit");
      break;
    } else if (strncmp(line,"send ",5)==0) {
      uint32_t word;
      if(voice_word(line+5,&word)) {
        result=send_to(endpoint,word);
        if(!result)printf("OK send %08x\n",(unsigned)word);
      }
    }
    if(result) printf("ERR %d %s\n",result,line);
  }
  if(probe_destination)MIDIEndpointDispose(probe_destination);
  if(return_endpoint)MIDIEndpointDispose(return_endpoint);
  if(endpoint)MIDIEndpointDispose(endpoint);
  MIDIClientDispose(client);
  return 0;
#else
  fputs("A CoreMIDI host requires macOS. --pack only checks packet encoding.\n",stderr);
  return 2;
#endif
}
