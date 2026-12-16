// ==UserScript==
// @id iitc-grouped-comm
// @name IITC Plugin: Grouped Comm
// @category Misc
// @version 0.1.0
// @namespace https://tempuri.org/iitc/grouped-comm
// @description Grouped Comm Plugin for IIC
// @match https://intel.ingress.com/*
// @grant none
// ==/UserScript==

// Wrapper function that will be stringified and injected
// into the document. Because of this, normal closure rules
// do not apply here.
function wrapper(plugin_info) {
    // Make sure that window.plugin exists. IITC defines it as a no-op function,
    // and other plugins assume the same.
    if(typeof window.plugin !== 'function') window.plugin = function() {};

    // ID/name of the plugin
    plugin_info.pluginId = 'grouped-comm';

    // ESLint directives for identifiers that are provided externally by the main
    // IITC script or third-party libraries. This prevents editor warnings like
    // "no-undef" and "no-unused-vars" in this file.
    /* global IITC:readonly, L:readonly, $ */
    /* exported setup, changelog */

    var changelog = [];

    // The entry point for this plugin.
    function setup() {
        // Groups the user expanded, keyed by the group key
        const expandedGroups = new Set();

        function getMarkupOrder(data) {
            for (const ent of data.markup) {
                switch (ent[1].plain) {
                    case ' captured ':
                        return 0;
                    case ' deployed a Resonator on ':
                        return 1;
                    case ' linked from ':
                        return 2;
                    case ' created a Control Field @':
                        return 3;
                    case 'Your Portal ':
                        return 4;
                    case 'Your Link ':
                        return 5;
                    case ' Link ':
                        return 6;
                    case ' Control Field @':
                        return 7;
                }
            }
            return 8;
        }

        function buildGroups(data, guids) {
            const groupMap = new Map();
            for (const guid of guids) {
                const parsed = data[guid][4];
                const groupKey = `${parsed.time}-${parsed.player.name}`;
                groupMap.getOrInsert(groupKey, []).push(data[guid]);
            }
            return [...groupMap.entries().map(([key, msgs]) => getGroupInfo(key, msgs, data))];
        }

        function sortMessagesInGroup(msgs, data) {
            return msgs.toSorted((a, b) => {
                const pa = a[4];
                const pb = b[4];
                return pa.time - pb.time
                || pa.groupOrder - pb.groupOrder;
            });
        }

        function getGroupInfo(key, msgs, data) {
            const sortedMsgs = sortMessagesInGroup(msgs, data);
            const result = {
                key,
                ...getGroupHeaderMarkupAndType(sortedMsgs),
                msgs: sortedMsgs
            };
            if (result.headerMarkup) {
                result.headerHtml = renderGroupHeaderRow(result);
            }
            return result;
        }

        function markupMatches(markup, ...patterns) {
            if (markup.length !== patterns.length) {
                return false;
            }
            for (let i = 0; i < patterns.length; i++) {
                const pattern = patterns[i];
                if (pattern && pattern !== markup[i][0] && pattern !== markup[i][1].plain) {
                    return false;
                }
            }
            return true;
        }

        function textMarkup(plain) {
            return ['TEXT', {plain}];
        }

        IITC.comm.messageTransformFunctions.unshift(data => {
            const markup = data.markup;
            if (markupMatches(markup, 'Your Portal ', 'PORTAL', ' is under attack by ', 'PLAYER')) {
                return [markup[3], textMarkup(' attacks your Portal '), markup[1]];
            }
            if (markupMatches(markup, 'Your Portal ', 'PORTAL', ' neutralized by ', 'PLAYER')) {
                return [markup[3], textMarkup(' neutralized your Portal '), markup[1]];
            }
            if (markupMatches(markup, 'Your Link ', 'PORTAL', ' to ', 'PORTAL', ' destroyed by ', 'PLAYER')) {
                return [markup[5], textMarkup(' destroyed your Link '), markup[1], markup[2], markup[3]];
            }
            return markup;
        });

        function getPortalKey(portalMarkup) {
            return `${portalMarkup[1].latE6},${portalMarkup[1].lngE6}`;
        }

        function getLinkKey(fromPortalMarkup, toPortalMarkup) {
            return `${getPortalKey(fromPortalMarkup)}-${getPortalKey(toPortalMarkup)}`;
        }

        function incrementPortalValue(map, portalMarkup) {
            const portalKey = getPortalKey(portalMarkup);
            map.set(portalKey, (map.get(portalKey) ?? 0) + 1);
        }

        function getActions(msgs) {
            let portalsCaptured = 0;
            let resonatorsDeployed = 0;
            let linksCreated = 0;
            let fieldsCreated = 0;
            let fieldsCreatedMU = [];
            let kineticCapsulesReady = 0;
            let resonatorsDestroyed = 0;
            let portalsNeutralized = 0;
            let linksDestroyed = new Set();
            let fieldsDestroyed = 0;
            let fieldsDestroyedMU = 0;
            let atPortalCounts = new Map();

            for (const msg of msgs) {
                const markup = msg[4].markup;
                if (markupMatches(markup, 'PLAYER', ' captured ', 'PORTAL')) {
                    portalsCaptured++;
                    incrementPortalValue(atPortalCounts, markup[2]);
                } else if (markupMatches(markup, 'PLAYER', ' deployed a Resonator on ', 'PORTAL')) {
                    resonatorsDeployed++;
                    incrementPortalValue(atPortalCounts, markup[2]);
                } else if (markupMatches(markup, 'PLAYER', ' linked ', 'PORTAL', ' to ', 'PORTAL')) {
                    linksCreated++;
                    incrementPortalValue(atPortalCounts, markup[2]);
                    incrementPortalValue(atPortalCounts, markup[4]);
                } else if (markupMatches(markup, 'FACTION', ' agent ', 'PLAYER', ' linked from ', 'PORTAL', ' to ', 'PORTAL')) {
                    linksCreated++;
                    incrementPortalValue(atPortalCounts, markup[4]);
                    incrementPortalValue(atPortalCounts, markup[6]);
                } else if (markupMatches(markup, 'FACTION', ' agent ', 'PLAYER', ' created a Control Field @', 'PORTAL', ' +', 'TEXT', ' MUs')) {
                    fieldsCreated++;
                    fieldsCreatedMU.push(Number(markup[6][1].plain));
                    incrementPortalValue(atPortalCounts, markup[4]);
                } else if (markupMatches(markup, 'PLAYER', ' destroyed a Resonator on ', 'PORTAL')) {
                    resonatorsDestroyed++;
                    incrementPortalValue(atPortalCounts, markup[2]);
                } else if (markupMatches(markup, 'Agent ', 'PLAYER', ' destroyed the ', 'FACTION', ' Link ', 'PORTAL', ' to ', 'PORTAL')) {
                    const fromPortalMarkup = markup[5];
                    const toPortalMarkup = markup[7];
                    incrementPortalValue(atPortalCounts, fromPortalMarkup);
                    incrementPortalValue(atPortalCounts, toPortalMarkup);
                    linksDestroyed.add(getLinkKey(fromPortalMarkup, toPortalMarkup));
                } else if (markupMatches(markup, 'Agent ', 'PLAYER', ' destroyed the ', 'FACTION', ' Control Field @', 'PORTAL', ' -', 'TEXT', ' MUs')) {
                    incrementPortalValue(atPortalCounts, markup[5]);
                    fieldsDestroyed++;
                    fieldsDestroyedMU += Number(markup[7][1].plain);
                } else if (markupMatches(markup, 'Your Portal ', 'PORTAL', ' is under attack by ', 'PLAYER')) {
                    incrementPortalValue(atPortalCounts, markup[1]);
                } else if (markupMatches(markup, 'Your Portal ', 'PORTAL', ' neutralized by ', 'PLAYER')) {
                    portalsNeutralized++;
                    incrementPortalValue(atPortalCounts, markup[1]);
                } else if (markupMatches(markup, 'Your Link ', 'PORTAL', ' to ', 'PORTAL', ' destroyed by ', 'PLAYER')) {
                    const fromPortalMarkup = markup[1];
                    const toPortalMarkup = markup[3];
                    incrementPortalValue(atPortalCounts, fromPortalMarkup);
                    incrementPortalValue(atPortalCounts, toPortalMarkup);
                    linksDestroyed.add(getLinkKey(fromPortalMarkup, toPortalMarkup));
                } else if (markupMatches(markup, 'Your Kinetic Capsule now ready.')) {
                    kineticCapsulesReady++;
                } else {
                    console.warn('unknown markup: ', markup);
                }
            }

            return {
                portalsCaptured,
                resonatorsDeployed,
                linksCreated,
                fieldsCreated,
                fieldsCreatedMU,
                kineticCapsulesReady,
                resonatorsDestroyed,
                portalsNeutralized,
                linksDestroyed,
                fieldsDestroyed,
                fieldsDestroyedMU,
                atPortalCounts
            };
        }

        function getGroupHeaderMarkupAndType(msgs) {
            if (msgs.length === 1) {
                return {
                    type: 'bodyOnly'
                };
            }

            const actions = getActions(msgs);

            if (msgs.length === actions.kineticCapsulesReady) {
                // Combine multiple kinetic capsules
                return {
                    type: 'headerOnly',
                    headerMarkup: [textMarkup(`${actions.kineticCapsulesReady} Kinetic Capsules now ready.`)]
                };
            }

            if (msgs.length === 2 && actions.portalsCaptured === 1 && actions.resonatorsDeployed === 1) {
                // Combine capture and associated resonator deployment into a single message
                return {
                    type: 'headerOnly',
                    headerMarkup: [...msgs[0][4].markup, textMarkup(' and deployed a resonator')]
                };
            }

            if (actions.linksCreated === 1 && actions.linksCreated + actions.fieldsCreated === msgs.length) {
                // Combine link and resulting fields into a single message
                const combinedMU = actions.fieldsCreatedMU.map(mu => `+${mu} MUs`).join(', ');
                return {
                    type: 'headerOnly',
                    headerMarkup: [...msgs[0][4].markup, textMarkup(` (${combinedMU})`)]
                };
            }

            if (actions.linksCreated === msgs.length) {
                // Machina is able to link to multiple portals at the same time
                return {
                    type: 'expandable',
                    headerMarkup: msgs[0][4].markup.toSpliced(4, 1, textMarkup(` ${actions.linksCreated} portals`))
                };
            }

            const commonPortalEntry = actions.atPortalCounts.entries().find(([_, count]) => count === msgs.length);
            if (commonPortalEntry && actions.resonatorsDestroyed === msgs.length) {
                // A flipcard produces multiple resonator destroyed messages
                return {
                    type: 'headerOnly',
                    headerMarkup: msgs[0][4].markup.toSpliced(1, 1, textMarkup(` destroyed ${actions.resonatorsDestroyed} Resonators on `))
                };
            }

            if (commonPortalEntry && actions.portalsNeutralized <= 1) {
                const playerMarkup = msgs[0][4].markup.find(m => m[0] === 'PLAYER');
                const portalMarkup = msgs[0][4].markup.find(m => getPortalKey(m) === commonPortalEntry[0]);
                const fieldsText = actions.fieldsDestroyed ? ` and ${actions.fieldsDestroyed} fields (-${actions.fieldsDestroyedMU} MUs)` : '';
                const linksAndFieldsText = `${actions.linksDestroyed.size} links${fieldsText}`;
                if (actions.portalsNeutralized === 1) {
                    return {
                        type: 'expandable',
                        headerMarkup: [playerMarkup, textMarkup(' destroyed your Portal '), portalMarkup, textMarkup(` with ${linksAndFieldsText}`)]
                    };
                } else {
                    return {
                        type: 'expandable',
                        headerMarkup: [playerMarkup, textMarkup(` destroyed ${linksAndFieldsText} on `), portalMarkup]
                    };
                }
            }

            return {
                type: 'bodyOnly'
            };
        }

        function renderGroupHeaderRow(group) {
            return IITC.comm.renderMsgRow(asMessageDetails(group));
        }

        const parseMsgDataOriginal = IITC.comm.parseMsgData;
        IITC.comm.parseMsgData = function (data) {
            const result = parseMsgDataOriginal(data);
            result.groupKey = `${result.time}-${result.player.name}`;
            result.groupOrder = getMarkupOrder(result);
            return result;
        };

        function modifyHtml(msg, ...modifiers) {
            return modifiers.reduce((current, modifier) => {
                if (!modifier) {
                    return current;
                }
                return current.toSpliced(2, 1, modifier(current[2]));
            }, msg);
        }

        function groupKeyAdder(groupKey) {
            return html => html.replace(/^<tr /, `<tr data-comm-group="${groupKey}" `);
        }

        function classAdder(cls) {
            return html => html.replace('class="', `class="${cls} `);
        }

        function toggleAdder(expanded) {
            return html => html.replace(/(<\/td><\/tr>)$/, `<span class="comm-group-toggle">${getToggleLabel(expanded)}</span>$1`);
        }

        function getToggleLabel(expanded) {
            return expanded ? '−' : '+';
        }

        function asMessageDetails(group) {
            const firstMsgDetails = group.msgs[0][4];
            return {
                ...firstMsgDetails,
                guid: group.key,
                markup: group.headerMarkup
            };
        }

        function asMessage(group) {
            const firstMsg = group.msgs[0];
            return [firstMsg[0], firstMsg[1], group.headerHtml, asMessageDetails(group)];
        }

        const renderDataOriginal = IITC.comm.renderData;
        IITC.comm.renderData = function (data, element, likelyWereOldMsgs, sortedGuids) {
            if (!sortedGuids) {
                return renderDataOriginal(data, element, likelyWereOldMsgs, sortedGuids);
            }

            const filteredGuids = sortedGuids
            .filter((guid) => !IITC.comm.declarativeMessageFilter.filterMessage(data[guid][4]))
            const groups = buildGroups(data, filteredGuids);

            // Hand IITC a view of the data in which group headers and
            // normal comm messages are intertwined.
            const guidsIncludingGroupKeys = [];
            const view = {};
            for (const group of groups) {
                const expanded = expandedGroups.has(group.key) || group.type === 'bodyOnly';
                if (group.type !== 'bodyOnly') {
                    guidsIncludingGroupKeys.push(group.key);
                    view[group.key] = modifyHtml(
                        asMessage(group),
                        groupKeyAdder(group.key),
                        classAdder('comm-group-header'),
                        group.type === 'expandable' && toggleAdder(expanded)
                    );
                }
                if (group.type !== 'headerOnly') {
                    group.msgs.forEach((msg, index) => {
                        const guid = msg[4].guid;
                        guidsIncludingGroupKeys.push(guid);
                        view[guid] = modifyHtml(
                            msg,
                            groupKeyAdder(group.key),
                            (index !== 0 || group.type === 'expandable') && classAdder('comm-extra-row'),
                            !expanded && classAdder('comm-collapsed')
                        );
                    });
                }
            }

            return renderDataOriginal(view, element, likelyWereOldMsgs, guidsIncludingGroupKeys);
        };

        $(document).on('click', '#chat .comm-group-toggle', function (event) {
            event.preventDefault();
            event.stopPropagation();
            const row = this.closest('tr');
            const groupKey = row.dataset.commGroup;
            const expand = !expandedGroups.has(groupKey);
            if (expand) {
                expandedGroups.add(groupKey);
            } else {
                expandedGroups.delete(groupKey);
            }
            for (const extra of row.parentNode.querySelectorAll('tr.comm-extra-row')) {
                if (extra.dataset.commGroup === groupKey) {
                    extra.classList.toggle('comm-collapsed', !expand);
                }
            }
            this.textContent = getToggleLabel(expand);
        });

        $('<style>').prop('type', 'text/css').text(`
#chat tr.comm-extra-row > td:nth-child(1), #chat tr.comm-extra-row > td:nth-child(2) {
    visibility: hidden;
}

#chat tr:has(+ tr.comm-extra-row:not(.comm-collapsed)) > td {
    padding-bottom: 0;
}

#chat tr.comm-extra-row.comm-collapsed {
    display: none;
}

#chat .comm-group-toggle {
    margin-left: 0.5em;
    padding: 0 0.4em;
    border-radius: 3px;
    background: rgba(255, 255, 255, 0.15);
    cursor: pointer;
    white-space: nowrap;
    font-size: smaller;
}
`).appendTo('head');


    }

    // Add an info property for IITC's plugin system
    setup.info = plugin_info;

    // Add the changelog property to the info object for IITC's plugin system
    if (typeof changelog !== 'undefined') setup.info.changelog = changelog;

    // Make sure window.bootPlugins exists and is an array
    if (!window.bootPlugins) window.bootPlugins = [];
    // Add our startup hook
    window.bootPlugins.push(setup);
    // If IITC has already booted, immediately run the 'setup' function
    if (window.iitcLoaded && typeof setup === 'function') setup();
}

// Create a script element to hold our content script
var script = document.createElement('script');
var info = {};

// GM_info is defined by the assorted monkey-themed browser extensions
// and holds information parsed from the script header.
if (typeof GM_info !== 'undefined' && GM_info && GM_info.script) {
    info.script = {
        version: GM_info.script.version,
        name: GM_info.script.name,
        description: GM_info.script.description
    };
}

// Create a text node and our IIFE inside of it
var textContent = document.createTextNode('('+ wrapper +')('+ JSON.stringify(info) +')');
// Add some content to the script element
script.appendChild(textContent);
// Finally, inject it... wherever.
(document.body || document.head || document.documentElement).appendChild(script);
