// @@@LICENSE
//
//      Copyright (c) 2010-2012 Hewlett-Packard Development Company, L.P.
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
// http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.
//
// LICENSE@@@

enyo.kind({
	name: "PowerdService",
	kind: enyo.Component,
	published: {
		charging: false,
		batteryLevel: 10
	},

	components: [
		{kind:enyo.PalmService, name:"batteryStatus", service:"palm://com.palm.bus/signal/", method:"addmatch", subscribe:true, onResponse:"handlePowerNotifications"},
		{kind:"PalmService", name:"usbdockstatus", service:"palm://com.palm.bus/signal/", method:"addmatch", subscribe:true, onResponse:"handlePowerNotifications"},
		{kind:"PalmService", name:"chargerStatusQuery", service:"palm://com.webos.service.battery/com/palm/power/", method:"chargerStatusQuery", onResponse:"handleChargerStatus"},

		{kind:"PalmService", name:"powerKeyPressed", service:"palm://com.palm.bus/signal/", method:"addmatch", subscribe:true, onResponse:"powerOffHandleNotifications"},
	],

	create: function() {
		this.inherited(arguments);
		this.initialize();
		this.powerOffInit();
		this.g11nPercent = new enyo.g11n.NumberFmt({style:"percent"});
	},

	//Register for Service status.
	initialize: function() {
		this.powerSource = {};
		this.$.batteryStatus.call({"category":"/com/palm/power","method":"batteryStatus"});
		this.$.usbdockstatus.call({"category":"/com/palm/power","method":"USBDockStatus"});
		this.isCharging = false;
		this.chargingBannerShown = false;
		this.notChargingAlertShown = false;
		this.notChargingAlertTimer = undefined;
		
		setTimeout(enyo.bind(this, "statusQuery"), 2000);
	},
	
	statusQuery: function() {
		this.$.chargerStatusQuery.call();
	},

	handleChargerStatus: function(inSender, inResponse) {
		// Charging alone counts too: batteryd reports a supply it cannot classify
		// (a wireless charger the kernel only marks "online") with neither
		// DockConnected nor USBConnected set, and USBName "none".
		if(inResponse.DockConnected || inResponse.USBConnected || inResponse.Charging) {
			//This is the scenario where dock is detected but it's not placed it properly on the dock.
			if(inResponse.DockConnected && !inResponse.DockPower) {
				this.chargingBannerShown = false;
				this.isCharging = false;
				return;
			}
			
			if (inResponse.Charging) {
				this.isCharging = true;

				if(enyo.windows.fetchWindow("LowBatteryAlert")) {
					enyo.windows.fetchWindow("LowBatteryAlert").close();
				}

				if(this.notChargingAlertTimer) {
					try{
						clearTimeout(this.notChargingAlertTimer);
					}catch(e) {}
					this.notChargingAlertTimer = undefined;
				}

				if(enyo.windows.fetchWindow("NotChargingAlert")) {
					enyo.windows.fetchWindow("NotChargingAlert").close();
				}

				// Whatever is charging it: a PC port ("pc"), a direct charger and
				// an unclassified supply charge the battery as much as a wall
				// adapter or a dock does.
				if(!this.chargingBannerShown) {
					var soundClassName = enyo.application.getTelephonyService().getOnActiveCall() ? "none" : "notifications";
					enyo.windows.addBannerMessage($L("Charging Battery"), "{}",'/usr/palm/applications/com.palm.systemui/images/notification-charging.png', soundClassName, "/usr/palm/sounds/charging.mp3");
					this.chargingBannerShown = true;
				}  
			}
			else {
				this.chargingBannerShown = false;
				this.isCharging = false;

				if (this.batteryLevel < enyo.application.getSysUpdateService().getMinBatThresholdForUpdate()) {
					enyo.application.getSysUpdateService().closeAllUpdateAlerts();
				}

				if(inResponse.Full) {
					// A full battery takes no charge from any charger, so a supply
					// that delivers none to it is not one too weak to charge from.
					// batteryd says so with "Full"; without this a full battery on
					// such a supply raised "Device May Not Charge"
					// (webOS-ports/meta-webos-ports#858).
					if(this.notChargingAlertTimer) {
						try{
							clearTimeout(this.notChargingAlertTimer);
						}catch(e) {}
						this.notChargingAlertTimer = undefined;
					}

					if(enyo.windows.fetchWindow("NotChargingAlert")) {
						enyo.windows.fetchWindow("NotChargingAlert").close();
					}
				}
				else if(!this.notChargingAlertShown && inResponse.USBName != "pc") { //we don't want this alert when connected PC.
					this.notChargingAlertTimer = setTimeout(enyo.bind(this, "showNotChargingAlert"), 2000);
					this.notChargingAlertShown = true;
				}
			}
		}

		else {
			this.chargingBannerShown = false;
			this.isCharging = false;
			this.notChargingAlertShown = false;

			if(this.notChargingAlertTimer) {
				try{
					clearTimeout(this.notChargingAlertTimer);
				}catch(e) {}
				this.notChargingAlertTimer = undefined;
			}
			if(enyo.windows.fetchWindow("NotChargingAlert"))
				enyo.windows.fetchWindow("NotChargingAlert").close();

		}
	},

	/*
 	* Handle power and charging notifications
	 */
	handlePowerNotifications: function(inSender, inResponse) {
		this.$.chargerStatusQuery.call()
		// Is the battery level provided?
		if (inResponse.percent_ui != undefined) {

			this.batteryLevel = inResponse.percent_ui;

			if (!this.isCharging) {
				//Show Banner Message if the Battery level is below 20%
				if(this.batteryLevel <= 25) {

					var batPercentString = this.g11nPercent.format(this.batteryLevel);
					var batteryalert = new enyo.g11n.Template($L("#{formattedBatteryLevel} battery remaining")).evaluate({formattedBatteryLevel: batPercentString});

					if(this.batteryLevel <= 5 && !this.batteryLevel5Shown) {
						this.batteryLevel5Shown = true;
						enyo.windows.openPopup("app/PowerdAlerts/powerdalerts.html", "LowBatteryAlert", {}, {sound:"/usr/palm/sounds/battery_low.mp3", soundclass:"alerts"}, 140);
					}
					else if(this.batteryLevel > 5 && this.batteryLevel <= 10 && !this.batteryLevel10Shown) {
						this.batteryLevel10Shown = true;
						enyo.windows.addBannerMessage(batteryalert, "{}",'/usr/palm/applications/com.palm.systemui/images/battery-0.png', "notifications");
					}
					else if(this.batteryLevel > 10 && this.batteryLevel <= 20 && !this.batteryLevel20Shown) {
						this.batteryLevel20Shown = true;
						enyo.windows.addBannerMessage(batteryalert, "{}",'/usr/palm/applications/com.palm.systemui/images/battery-1.png', "notifications");
					}
				}

				if (this.batteryLevel < enyo.application.getSysUpdateService().getMinBatThresholdForUpdate()) {
					enyo.application.getSysUpdateService().closeAllUpdateAlerts();
				}
			}

			if(this.batteryLevel > 5 && this.batteryLevel <= 10) {
				this.batteryLevel5Shown = false;
			}
			else if(this.batteryLevel > 10 && this.batteryLevel <= 20) {
				this.batteryLevel10Shown = false;
			}
			else if(this.batteryLevel > 20) {
				this.batteryLevel20Shown = false;
			}

			//Update the Software Update Alert
	        if (this.batteryLevel >= enyo.application.getSysUpdateService().getMinBatThresholdForUpdate()) {
				enyo.application.getSysUpdateService().updateBatteryLevelInAlert();
			}
			return;
		}
	},

	showNotChargingAlert: function() {
		enyo.windows.openPopup("app/PowerdAlerts/powerdalerts.html", "NotChargingAlert", {}, undefined, 175);
		this.notChargingAlertTimer = undefined;
	},

	/*
	 * Register to receive power off notifications
	 */
	powerOffInit: function() {
		this.$.powerKeyPressed.call({
			"category": "/com/palm/display",
			"method": "powerKeyPressed"
		});
	},


	/*
	 * Handle power off notifications
	 */
	powerOffHandleNotifications: function(inSender, inResponse) {
	    if (inResponse["showDialog"]) {
			var wCard = enyo.windows.fetchWindow("ResetAlert");
			if(wCard)
				return;
	       this.showPowerOffAlert(); 
	    }
	},

	/*
	 * Show Power Off Alert
	 */
	showPowerOffAlert: function() {
		var wCard = enyo.windows.fetchWindow("PowerOffAlert");
		if(!wCard) {
			// Five buttons and the gaps around them; a popup cannot be resized
			// once it is open, so a height short of the content cuts the bottom
			// buttons off. On a phone (stylesheets/notifications.css, .phone-ui):
			// 7px above, then each 52px button with 4px under it, then 3px - 290.
			// On a tablet, Enyo's own buttons, as 3.0.5 had them: 3px above, each
			// 40px button 6px apart, 3px below - 230.
			var height = (typeof UiScale !== "undefined" && UiScale.tablet()) ? 230 : 290;
			enyo.windows.openPopup("app/PowerdAlerts/powerdalerts.html", "PowerOffAlert", {}, undefined, height);
		}
	},

});
